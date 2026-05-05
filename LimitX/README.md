# 🚦 Rate Limiter

A production-grade rate limiting library implementing **4 algorithms** used in real-world systems like Cloudflare, AWS API Gateway, and Nginx. Built with Cloudflare Workers / Edge in mind.

---

## 📐 Algorithms Implemented

| Algorithm | Best For | Allows Burst | Memory |
|---|---|---|---|
| **Token Bucket** | API rate limiting with burst | ✅ Yes | Low |
| **Sliding Window** | Smooth, precise limiting | ❌ No | Medium |
| **Fixed Window** | Simple quota per interval | ❌ No | Low |
| **Leaky Bucket** | Traffic shaping / smoothing | ❌ No | Low |

---

## 🚀 Quick Start

```bash
npm install
npm test        # Run test suite
npm start       # Start demo Express server
```

---

## 💡 Usage

### Token Bucket
```js
const { TokenBucket } = require('./src/rateLimiter');

const bucket = new TokenBucket({
  capacity: 10,        // Max tokens (burst size)
  refillRate: 5,       // Tokens added per interval
  refillInterval: 1000 // Interval in ms (default: 1000)
});

const result = bucket.consume(); // consume 1 token
// { allowed: true, remaining: 9, retryAfter: 0 }

const result2 = bucket.consume(3); // consume 3 tokens at once
```

### Sliding Window
```js
const { SlidingWindowLimiter } = require('./src/rateLimiter');

const limiter = new SlidingWindowLimiter({
  windowMs: 60_000,    // 1 minute window
  maxRequests: 100     // Max requests per window
});

const result = limiter.consume('user_123');
// { allowed: true, remaining: 99, count: 1, retryAfter: 0 }
```

### Fixed Window
```js
const { FixedWindowLimiter } = require('./src/rateLimiter');

const limiter = new FixedWindowLimiter({
  windowMs: 60_000,
  maxRequests: 100
});

const result = limiter.consume('ip_address');
// { allowed: true, remaining: 99, windowResetAt: 1700000060000 }
```

### Leaky Bucket
```js
const { LeakyBucket } = require('./src/rateLimiter');

const bucket = new LeakyBucket({
  capacity: 10,        // Queue size
  leakRate: 5,         // Requests leaked per interval
  leakInterval: 1000   // Interval in ms
});

const result = bucket.consume();
```

### Composite (Multiple Rules)
```js
const { CompositeLimiter, SlidingWindowLimiter } = require('./src/rateLimiter');

const composite = new CompositeLimiter([
  {
    name: 'per-ip',
    limiter: new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 200 }),
    keyFn: (ctx) => ctx.ip
  },
  {
    name: 'per-user',
    limiter: new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 60 }),
    keyFn: (ctx) => ctx.userId
  }
]);

const result = composite.consume({ ip: '1.2.3.4', userId: 'abc' });
// { allowed: false, failedRule: 'per-user', results: [...] }
```

---

## 🌐 Express Middleware

```js
const { createMiddleware } = require('./src/middleware');
const { SlidingWindowLimiter } = require('./src/rateLimiter');

app.use('/api/', createMiddleware(
  new SlidingWindowLimiter({ windowMs: 60_000, maxRequests: 100 }),
  { keyFn: (req) => req.ip }
));
```

**Response Headers added automatically:**
- `X-RateLimit-Remaining` — requests left in window
- `Retry-After` — seconds until reset (when limited)
- `X-RateLimit-RetryAfter` — milliseconds until reset

---

## ☁️ Cloudflare Workers

```js
// In your Worker:
import { CFSlidingWindowLimiter } from './src/cloudflareWorker';

export default {
  async fetch(request, env) {
    const limiter = new CFSlidingWindowLimiter(env.RATE_LIMIT_KV, {
      windowMs: 60_000,
      maxRequests: 100
    });

    const ip = request.headers.get('CF-Connecting-IP');
    const result = await limiter.consume(ip);

    if (!result.allowed) {
      return new Response('Too Many Requests', {
        status: 429,
        headers: result.headers
      });
    }
    // ... handle request
  }
};
```

**wrangler.toml setup:**
```toml
[[kv_namespaces]]
binding = "RATE_LIMIT_KV"
id = "YOUR_KV_NAMESPACE_ID"
```

Deploy:
```bash
npx wrangler kv:namespace create "RATE_LIMIT_KV"
npx wrangler deploy
```

---

## 🧪 Tests

```
npm test
```

```
═══════════════════════════════════════
       Rate Limiter Test Suite
═══════════════════════════════════════

📦 Token Bucket
  ✅ Request 1 allowed
  ✅ Request 2 allowed
  ...
  ✅ 6th request denied (bucket empty)
  ✅ RetryAfter > 0 when denied
  ✅ Request allowed after refill

🪟 Sliding Window
  ...

Results: 30 passed, 0 failed
═══════════════════════════════════════
```

---

## 📁 Project Structure

```
rate-limiter/
├── src/
│   ├── rateLimiter.js       # Core algorithms (4 implementations)
│   ├── middleware.js        # Express middleware factory
│   └── cloudflareWorker.js  # Cloudflare Workers + KV integration
├── tests/
│   └── rateLimiter.test.js  # Full test suite (30 tests)
├── examples/
│   └── server.js            # Demo Express server
├── wrangler.toml            # Cloudflare Workers config
├── package.json
└── README.md
```

---

## 🔑 Design Decisions

### Why Sliding Window over Fixed Window?
Fixed window has a **boundary spike** problem: a user could make N requests at 11:59 and N more at 12:00, bypassing the limit in a short burst. Sliding window tracks exact timestamps to prevent this.

### Why Token Bucket for APIs?
Token bucket **allows controlled bursts** — a user can make 10 requests instantly if they haven't used their tokens, then is rate-limited. This is user-friendly for bursty but infrequent usage.

### Why KV for Cloudflare?
Cloudflare Workers are stateless and run on edge nodes worldwide. **KV provides eventually-consistent distributed state** with O(1) operations and global replication, ideal for rate limiting at the edge.

---

## 🛡️ HTTP 429 Response Format

```json
{
  "error": "Too Many Requests",
  "message": "Rate limit exceeded. Please slow down.",
  "retryAfter": 3420
}
```

---

## License

MIT
