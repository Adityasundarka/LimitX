/**
 * Rate Limiter Test Suite
 * Run: node tests/rateLimiter.test.js
 */

const {
  TokenBucket,
  SlidingWindowLimiter,
  FixedWindowLimiter,
  LeakyBucket,
  CompositeLimiter,
} = require("../src/rateLimiter");

let passed = 0;
let failed = 0;

function assert(condition, msg) {
  if (condition) {
    console.log(`  ✅ ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ─── Token Bucket Tests ───────────────────────────────────────────────────────
async function testTokenBucket() {
  console.log("\n📦 Token Bucket");

  const bucket = new TokenBucket({ capacity: 5, refillRate: 5, refillInterval: 1000 });

  // Should allow first 5
  for (let i = 0; i < 5; i++) {
    const r = bucket.consume();
    assert(r.allowed, `Request ${i + 1} allowed`);
  }

  // 6th should be denied
  const r6 = bucket.consume();
  assert(!r6.allowed, "6th request denied (bucket empty)");
  assert(r6.retryAfter > 0, "RetryAfter > 0 when denied");

  // After refill interval, tokens should replenish
  await sleep(1100);
  const rAfter = bucket.consume();
  assert(rAfter.allowed, "Request allowed after refill");
}

// ─── Sliding Window Tests ─────────────────────────────────────────────────────
async function testSlidingWindow() {
  console.log("\n🪟 Sliding Window");

  const limiter = new SlidingWindowLimiter({ windowMs: 500, maxRequests: 3 });

  // Allow 3
  for (let i = 0; i < 3; i++) {
    const r = limiter.consume("user1");
    assert(r.allowed, `Request ${i + 1} allowed`);
  }

  // 4th denied
  const r4 = limiter.consume("user1");
  assert(!r4.allowed, "4th request denied");

  // Different key should be independent
  const r_other = limiter.consume("user2");
  assert(r_other.allowed, "Different key (user2) is independent");

  // After window expires, allow again
  await sleep(600);
  const rNew = limiter.consume("user1");
  assert(rNew.allowed, "Request allowed after sliding window expired");

  // Test reset
  for (let i = 0; i < 3; i++) limiter.consume("user3");
  limiter.reset("user3");
  const rReset = limiter.consume("user3");
  assert(rReset.allowed, "Request allowed after explicit reset");
}

// ─── Fixed Window Tests ───────────────────────────────────────────────────────
async function testFixedWindow() {
  console.log("\n📅 Fixed Window");

  const limiter = new FixedWindowLimiter({ windowMs: 500, maxRequests: 3 });

  for (let i = 0; i < 3; i++) {
    const r = limiter.consume("ip1");
    assert(r.allowed, `Request ${i + 1} allowed`);
  }

  const r4 = limiter.consume("ip1");
  assert(!r4.allowed, "4th request denied in same window");
  assert(r4.windowResetAt > Date.now(), "windowResetAt is in the future");

  await sleep(600);
  const rNew = limiter.consume("ip1");
  assert(rNew.allowed, "Request allowed in new window");
}

// ─── Leaky Bucket Tests ───────────────────────────────────────────────────────
async function testLeakyBucket() {
  console.log("\n🪣 Leaky Bucket");

  const bucket = new LeakyBucket({ capacity: 3, leakRate: 3, leakInterval: 300 });

  for (let i = 0; i < 3; i++) {
    const r = bucket.consume();
    assert(r.allowed, `Request ${i + 1} enqueued`);
  }

  const r4 = bucket.consume();
  assert(!r4.allowed, "4th request rejected (bucket full)");

  await sleep(400);
  const rLeaked = bucket.consume();
  assert(rLeaked.allowed, "Request allowed after leak");
}

// ─── Composite Limiter Tests ──────────────────────────────────────────────────
async function testCompositeLimiter() {
  console.log("\n🔗 Composite Limiter");

  const ipLimiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 5 });
  const userLimiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 2 });

  const composite = new CompositeLimiter([
    { name: "ip", limiter: ipLimiter, keyFn: (ctx) => ctx.ip },
    { name: "user", limiter: userLimiter, keyFn: (ctx) => ctx.userId },
  ]);

  const ctx = { ip: "1.2.3.4", userId: "user_abc" };

  // First 2 should pass both
  for (let i = 0; i < 2; i++) {
    const r = composite.consume(ctx);
    assert(r.allowed, `Composite request ${i + 1} allowed`);
  }

  // 3rd hits user limit
  const r3 = composite.consume(ctx);
  assert(!r3.allowed, "3rd request denied by user rule");
  assert(r3.failedRule === "user", "Correctly identifies failing rule as 'user'");

  // Different user, same IP — IP limit not yet hit
  const ctx2 = { ip: "1.2.3.4", userId: "user_xyz" };
  const r_newUser = composite.consume(ctx2);
  assert(r_newUser.allowed, "New user under same IP is allowed");
}

// ─── Edge Cases ───────────────────────────────────────────────────────────────
async function testEdgeCases() {
  console.log("\n⚠️  Edge Cases");

  // Zero remaining
  const limiter = new SlidingWindowLimiter({ windowMs: 5000, maxRequests: 1 });
  limiter.consume("edge");
  const r = limiter.consume("edge");
  assert(r.remaining === 0, "Remaining is 0 when limited");
  assert(typeof r.retryAfter === "number", "RetryAfter is a number");

  // High burst
  const tb = new TokenBucket({ capacity: 1000, refillRate: 100, refillInterval: 1000 });
  let allAllowed = true;
  for (let i = 0; i < 1000; i++) {
    if (!tb.consume().allowed) { allAllowed = false; break; }
  }
  assert(allAllowed, "Token bucket allows full capacity burst");
  assert(!tb.consume().allowed, "Token bucket rejects after full burst");

  // Cleanup method
  const sw = new SlidingWindowLimiter({ windowMs: 100, maxRequests: 5 });
  sw.consume("temp");
  await sleep(150);
  sw.cleanup();
  assert(!sw.store.has("temp"), "Cleanup removes expired entries");
}

// ─── Run All ──────────────────────────────────────────────────────────────────
(async () => {
  console.log("═══════════════════════════════════════");
  console.log("       Rate Limiter Test Suite         ");
  console.log("═══════════════════════════════════════");

  await testTokenBucket();
  await testSlidingWindow();
  await testFixedWindow();
  await testLeakyBucket();
  await testCompositeLimiter();
  await testEdgeCases();

  console.log("\n═══════════════════════════════════════");
  console.log(`Results: ${passed} passed, ${failed} failed`);
  console.log("═══════════════════════════════════════");

  process.exit(failed > 0 ? 1 : 0);
})();
