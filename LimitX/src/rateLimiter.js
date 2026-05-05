/**
 * Rate Limiter Library
 * Implements: Token Bucket, Sliding Window, Fixed Window, Leaky Bucket
 * Designed for Cloudflare Edge / Workers-compatible environments
 */

// ─── Token Bucket ────────────────────────────────────────────────────────────
class TokenBucket {
  constructor({ capacity, refillRate, refillInterval = 1000 }) {
    this.capacity = capacity;
    this.tokens = capacity;
    this.refillRate = refillRate;
    this.refillInterval = refillInterval;
    this.lastRefill = Date.now();
  }

  _refill() {
    const now = Date.now();
    const elapsed = now - this.lastRefill;
    const tokensToAdd = Math.floor((elapsed / this.refillInterval) * this.refillRate);
    if (tokensToAdd > 0) {
      this.tokens = Math.min(this.capacity, this.tokens + tokensToAdd);
      this.lastRefill = now;
    }
  }

  consume(tokens = 1) {
    this._refill();
    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      return { allowed: true, remaining: this.tokens, retryAfter: 0 };
    }
    const retryAfter = Math.ceil(
      ((tokens - this.tokens) / this.refillRate) * this.refillInterval
    );
    return { allowed: false, remaining: this.tokens, retryAfter };
  }

  status() {
    this._refill();
    return { tokens: this.tokens, capacity: this.capacity };
  }
}

// ─── Sliding Window ──────────────────────────────────────────────────────────
class SlidingWindowLimiter {
  constructor({ windowMs, maxRequests }) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.store = new Map(); // key -> [timestamps]
  }

  consume(key = "global") {
    const now = Date.now();
    const windowStart = now - this.windowMs;

    if (!this.store.has(key)) this.store.set(key, []);
    const timestamps = this.store.get(key).filter((t) => t > windowStart);

    if (timestamps.length < this.maxRequests) {
      timestamps.push(now);
      this.store.set(key, timestamps);
      return {
        allowed: true,
        remaining: this.maxRequests - timestamps.length,
        retryAfter: 0,
        count: timestamps.length,
      };
    }

    const oldest = timestamps[0];
    const retryAfter = Math.ceil(oldest + this.windowMs - now);
    return {
      allowed: false,
      remaining: 0,
      retryAfter,
      count: timestamps.length,
    };
  }

  reset(key = "global") {
    this.store.delete(key);
  }

  cleanup() {
    const now = Date.now();
    for (const [key, timestamps] of this.store.entries()) {
      const valid = timestamps.filter((t) => t > now - this.windowMs);
      if (valid.length === 0) this.store.delete(key);
      else this.store.set(key, valid);
    }
  }
}

// ─── Fixed Window ────────────────────────────────────────────────────────────
class FixedWindowLimiter {
  constructor({ windowMs, maxRequests }) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
    this.windows = new Map(); // key -> { count, windowStart }
  }

  consume(key = "global") {
    const now = Date.now();
    const windowId = Math.floor(now / this.windowMs);

    if (!this.windows.has(key) || this.windows.get(key).windowId !== windowId) {
      this.windows.set(key, { count: 0, windowId });
    }

    const win = this.windows.get(key);
    if (win.count < this.maxRequests) {
      win.count++;
      return {
        allowed: true,
        remaining: this.maxRequests - win.count,
        retryAfter: 0,
        windowResetAt: (windowId + 1) * this.windowMs,
      };
    }

    return {
      allowed: false,
      remaining: 0,
      retryAfter: Math.ceil((windowId + 1) * this.windowMs - now),
      windowResetAt: (windowId + 1) * this.windowMs,
    };
  }
}

// ─── Leaky Bucket ────────────────────────────────────────────────────────────
class LeakyBucket {
  constructor({ capacity, leakRate, leakInterval = 1000 }) {
    this.capacity = capacity;
    this.queue = 0;
    this.leakRate = leakRate;
    this.leakInterval = leakInterval;
    this.lastLeak = Date.now();
  }

  _leak() {
    const now = Date.now();
    const elapsed = now - this.lastLeak;
    const leaked = Math.floor((elapsed / this.leakInterval) * this.leakRate);
    if (leaked > 0) {
      this.queue = Math.max(0, this.queue - leaked);
      this.lastLeak = now;
    }
  }

  consume() {
    this._leak();
    if (this.queue < this.capacity) {
      this.queue++;
      return { allowed: true, remaining: this.capacity - this.queue, retryAfter: 0 };
    }
    const retryAfter = Math.ceil(this.leakInterval / this.leakRate);
    return { allowed: false, remaining: 0, retryAfter };
  }
}

// ─── Multi-Key Composite Limiter ─────────────────────────────────────────────
class CompositeLimiter {
  constructor(rules) {
    // rules: [{ name, limiter, keyFn }]
    this.rules = rules;
  }

  consume(context = {}) {
    const results = [];
    for (const rule of this.rules) {
      const key = rule.keyFn ? rule.keyFn(context) : "global";
      const result = rule.limiter.consume(key);
      results.push({ rule: rule.name, key, ...result });
      if (!result.allowed) {
        return { allowed: false, failedRule: rule.name, results };
      }
    }
    return { allowed: true, results };
  }
}

module.exports = {
  TokenBucket,
  SlidingWindowLimiter,
  FixedWindowLimiter,
  LeakyBucket,
  CompositeLimiter,
};
