/**
 * Demo Express Server
 * Shows rate limiting in action across different endpoints
 * Run: node examples/server.js
 */

const express = require("express");
const {
  TokenBucket,
  SlidingWindowLimiter,
  FixedWindowLimiter,
} = require("../src/rateLimiter");
const { createMiddleware } = require("../src/middleware");

const app = express();
app.use(express.json());

// ─── Limiters ─────────────────────────────────────────────────────────────────

const slidingWindowLimiter = createMiddleware(
  new SlidingWindowLimiter({ windowMs: 10_000, maxRequests: 5 }),
  { keyFn: (req) => req.ip }
);

const tokenBucketLimiter = createMiddleware(
  new TokenBucket({ capacity: 3, refillRate: 1, refillInterval: 2000 }),
  { keyFn: (req) => req.ip }
);

const fixedWindowLimiter = createMiddleware(
  new FixedWindowLimiter({ windowMs: 10_000, maxRequests: 3 }),
  { keyFn: (req) => req.ip }
);

// ─── Routes ───────────────────────────────────────────────────────────────────

app.get("/", (req, res) => {
  res.json({
    message: "Rate Limiter Demo Server",
    endpoints: {
      "/api/sliding": "Sliding Window: 5 req / 10s",
      "/api/token": "Token Bucket: capacity=3, refill=1/2s",
      "/api/fixed": "Fixed Window: 3 req / 10s",
      "/api/status": "No limit - shows server status",
    },
  });
});

app.get("/api/sliding", slidingWindowLimiter, (req, res) => {
  res.json({
    success: true,
    algorithm: "Sliding Window",
    message: "Request allowed!",
    remaining: res.getHeader("X-RateLimit-Remaining"),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/token", tokenBucketLimiter, (req, res) => {
  res.json({
    success: true,
    algorithm: "Token Bucket",
    message: "Token consumed!",
    remaining: res.getHeader("X-RateLimit-Remaining"),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/fixed", fixedWindowLimiter, (req, res) => {
  res.json({
    success: true,
    algorithm: "Fixed Window",
    message: "Request allowed!",
    remaining: res.getHeader("X-RateLimit-Remaining"),
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/status", (req, res) => {
  res.json({ status: "ok", uptime: process.uptime() });
});

// ─── Start ────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`\n🚀 Rate Limiter Demo running at http://localhost:${PORT}`);
  console.log("Try hitting /api/sliding rapidly to see rate limiting in action!\n");
  console.log("  curl http://localhost:3000/api/sliding");
  console.log('  for i in {1..8}; do curl -s http://localhost:3000/api/sliding | python3 -m json.tool; done\n');
});

module.exports = app;
