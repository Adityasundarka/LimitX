/**
 * Express Middleware for Rate Limiting
 * Easily plug into any Express/Node.js application
 */

const {
  TokenBucket,
  SlidingWindowLimiter,
  FixedWindowLimiter,
  LeakyBucket,
  CompositeLimiter,
} = require("./rateLimiter");

/**
 * Generic rate limit middleware factory
 * @param {Object} limiter - Any limiter instance with .consume(key) method
 * @param {Object} options
 * @param {Function} options.keyFn - Extract key from req (default: IP)
 * @param {Function} options.onLimited - Custom handler when limited
 */
function createMiddleware(limiter, options = {}) {
  const {
    keyFn = (req) => req.ip || req.connection?.remoteAddress || "unknown",
    onLimited = null,
  } = options;

  return (req, res, next) => {
    const key = keyFn(req);
    const result = limiter.consume(key);

    // Attach rate limit info to response headers
    res.setHeader("X-RateLimit-Remaining", result.remaining ?? 0);
    if (result.retryAfter) {
      res.setHeader("Retry-After", Math.ceil(result.retryAfter / 1000));
      res.setHeader("X-RateLimit-RetryAfter", result.retryAfter);
    }

    if (result.allowed) {
      return next();
    }

    if (onLimited) return onLimited(req, res, next, result);

    return res.status(429).json({
      error: "Too Many Requests",
      message: "Rate limit exceeded. Please slow down.",
      retryAfter: result.retryAfter,
    });
  };
}

/**
 * Pre-built middlewares for common use cases
 */

// 100 requests / minute per IP (Sliding Window)
const standardApiLimit = createMiddleware(
  new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 100 })
);

// 10 requests / second per IP (Token Bucket)
const burstLimit = createMiddleware(
  new TokenBucket({ capacity: 10, refillRate: 10, refillInterval: 1000 })
);

// 5 login attempts / 15 minutes (Fixed Window)
const loginLimit = createMiddleware(
  new FixedWindowLimiter({ windowMs: 15 * 60_000, maxRequests: 5 }),
  { keyFn: (req) => `login:${req.ip}` }
);

// Composite: per-IP + per-user
function compositeUserLimit(getUserId) {
  return (req, res, next) => {
    const ipLimiter = new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 200 });
    const userLimiter = new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 60 });

    const composite = new CompositeLimiter([
      { name: "ip", limiter: ipLimiter, keyFn: () => req.ip },
      { name: "user", limiter: userLimiter, keyFn: () => getUserId(req) },
    ]);

    const result = composite.consume();
    if (result.allowed) return next();

    res.status(429).json({
      error: "Too Many Requests",
      failedRule: result.failedRule,
      retryAfter: result.results.find((r) => !r.allowed)?.retryAfter,
    });
  };
}

module.exports = {
  createMiddleware,
  standardApiLimit,
  burstLimit,
  loginLimit,
  compositeUserLimit,
};
