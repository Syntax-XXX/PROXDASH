import assert from "node:assert/strict";
import test from "node:test";
import { LoginThrottle } from "../src/lib/auth/login-throttle";

/** A throttle on a clock that only advances while an attempt waits. */
function setup() {
  const clock = { now: 1_000_000 };
  const throttle = new LoginThrottle(
    () => clock.now,
    async (ms) => {
      clock.now += ms;
    },
  );
  const attempt = async (address: string, succeeded = false) => {
    const before = clock.now;
    const permit = await throttle.acquire(address);
    if (permit.ok) permit.done(succeeded);
    return { ok: permit.ok, waited: clock.now - before };
  };
  return { clock, throttle, attempt };
}

test("a few typos cost nothing", async () => {
  const { attempt } = setup();
  for (let i = 0; i < 5; i += 1) assert.equal((await attempt("a")).waited, 0);
});

test("repeated failures wait longer, up to a limit, and are never locked out", async () => {
  const { attempt } = setup();
  const waits: number[] = [];
  for (let i = 0; i < 15; i += 1) {
    const result = await attempt("a");
    assert.equal(result.ok, true);
    waits.push(result.waited);
  }
  assert.deepEqual(waits.slice(5, 10), [1000, 2000, 4000, 8000, 10_000]);
  assert.equal(Math.max(...waits), 10_000);
});

test("another address is not affected by one attacker", async () => {
  const { attempt } = setup();
  for (let i = 0; i < 20; i += 1) await attempt("attacker");
  assert.equal((await attempt("admin", true)).waited, 0);
});

test("an attack from many addresses delays everyone by at most three seconds", async () => {
  const { attempt } = setup();
  for (let i = 0; i < 500; i += 1) await attempt(`bot-${i}`);
  const admin = await attempt("admin", true);
  assert.equal(admin.ok, true);
  assert.ok(admin.waited > 0 && admin.waited <= 3000, String(admin.waited));
});

test("a success in between does not reset the delay", async () => {
  const { attempt } = setup();
  for (let i = 0; i < 8; i += 1) await attempt("a");
  await attempt("a", true);
  assert.ok((await attempt("a")).waited >= 8000);
});

test("parallel attempts from one address are refused, not queued without limit", async () => {
  const { throttle } = setup();
  const permits = await Promise.all(Array.from({ length: 50 }, () => throttle.acquire("a")));
  assert.equal(permits.filter((p) => p.ok).length, 5);
  for (const permit of permits) if (permit.ok) permit.done(false);
  assert.equal((await throttle.acquire("a")).ok, true);
});

test("failures are forgotten after fifteen quiet minutes", async () => {
  const { attempt, clock } = setup();
  for (let i = 0; i < 10; i += 1) await attempt("a");
  clock.now += 16 * 60_000;
  assert.equal((await attempt("a")).waited, 0);
});
