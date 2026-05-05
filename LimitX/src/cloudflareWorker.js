/**
 * Cloudflare Workers Rate Limiter
 * Uses Cloudflare KV for distributed state across edge nodes
 * Compatible with Workers runtime (no Node.js APIs used)
 */

/**
 * Sliding Window Rate Limiter using Cloudflare KV
 *
 * Usage in wrangler.toml:
 *   [[kv_namespaces]]
 *   binding = "RATE_LIMIT_KV"
 *   id = "<your-kv-namespace-id>"
 */
class CFSlidingWindowLimiter {
  /**
   * @param {KVNamespace} kv - Cloudflare KV namespace binding
   * @param {Object} opts
   * @param {number} opts.windowMs
   * @param {number} opts.maxRequests
   */
  constructor(kv, { windowMs, maxRequests }) {
    this.kv = kv;
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  async consume(key) {
    const now = Date.now();
    const windowStart = now - this.windowMs;
    const kvKey = `rl:sw:${key}`;

    // Fetch existing timestamps
    const raw = await this.kv.get(kvKey);
    let timestamps = raw ? JSON.parse(raw) : [];

    // Prune old entries
    timestamps = timestamps.filter((t) => t > windowStart);

    if (timestamps.length < this.maxRequests) {
      timestamps.push(now);
      // TTL: expire KV entry after window + small buffer
      await this.kv.put(kvKey, JSON.stringify(timestamps), {
        expirationTtl: Math.ceil(this.windowMs / 1000) + 10,
      });
      return {
        allowed: true,
        remaining: this.maxRequests - timestamps.length,
        retryAfter: 0,
        headers: this._headers(true, this.maxRequests - timestamps.length, 0),
      };
    }

    const oldest = timestamps[0];
    const retryAfter = Math.ceil(oldest + this.windowMs - now);
    return {
      allowed: false,
      remaining: 0,
      retryAfter,
      headers: this._headers(false, 0, retryAfter),
    };
  }

  _headers(allowed, remaining, retryAfter) {
    return {
      "X-RateLimit-Limit": String(this.maxRequests),
      "X-RateLimit-Remaining": String(remaining),
      "X-RateLimit-Window": String(this.windowMs),
      ...(retryAfter ? { "Retry-After": String(Math.ceil(retryAfter / 1000)) } : {}),
    };
  }
}

/**
 * Token Bucket using Cloudflare KV
 */
class CFTokenBucketLimiter {
  constructor(kv, { capacity, refillRate, refillInterval = 1000 }) {
    this.kv = kv;
    this.capacity = capacity;
    this.refillRate = refillRate;
    this.refillInterval = refillInterval;
  }

  async consume(key, tokens = 1) {
    const kvKey = `rl:tb:${key}`;
    const now = Date.now();

    const raw = await this.kv.get(kvKey);
    let state = raw ? JSON.parse(raw) : { tokens: this.capacity, lastRefill: now };

    // Refill tokens
    const elapsed = now - state.lastRefill;
    const tokensToAdd = Math.floor((elapsed / this.refillInterval) * this.refillRate);
    if (tokensToAdd > 0) {
      state.tokens = Math.min(this.capacity, state.tokens + tokensToAdd);
      state.lastRefill = now;
    }

    if (state.tokens >= tokens) {
      state.tokens -= tokens;
      await this.kv.put(kvKey, JSON.stringify(state), { expirationTtl: 3600 });
      return { allowed: true, remaining: state.tokens, retryAfter: 0 };
    }

    const retryAfter = Math.ceil(
      ((tokens - state.tokens) / this.refillRate) * this.refillInterval
    );
    return { allowed: false, remaining: state.tokens, retryAfter };
  }
}

/**
 * Main Cloudflare Worker handler with rate limiting
 */
async function handleRequest(request, env) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const url = new URL(request.url);

  // Choose limiter based on path
  let limiter;
  if (url.pathname.startsWith("/api/login")) {
    limiter = new CFSlidingWindowLimiter(env.RATE_LIMIT_KV, {
      windowMs: 15 * 60_000,
      maxRequests: 5,
    });
  } else if (url.pathname.startsWith("/api/")) {
    limiter = new CFSlidingWindowLimiter(env.RATE_LIMIT_KV, {
      windowMs: 60_000,
      maxRequests: 100,
    });
  } else {
    // Public pages: higher limit
    limiter = new CFTokenBucketLimiter(env.RATE_LIMIT_KV, {
      capacity: 200,
      refillRate: 50,
      refillInterval: 1000,
    });
  }

  const result = await limiter.consume(ip);

  if (!result.allowed) {
    return new Response(
      JSON.stringify({
        error: "Too Many Requests",
        retryAfter: result.retryAfter,
      }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          ...(result.headers || {}),
        },
      }
    );
  }

  // Continue to origin / handler
  return new Response(JSON.stringify({ message: "OK", remaining: result.remaining }), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
      ...(result.headers || {}),
    },
  });
}

export default { fetch: handleRequest };

module.exports = { CFSlidingWindowLimiter, CFTokenBucketLimiter, handleRequest };
