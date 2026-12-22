import assert from "node:assert/strict";
import test from "node:test";
import {
  normalizeIp,
  parseTrustedProxies,
  rateLimitBucket,
  resolveClientIp,
} from "../src/lib/net/client-ip";

const none = parseTrustedProxies("");
const proxies = parseTrustedProxies("127.0.0.1, 192.0.2.0/28, 2001:db8:1::/48");

test("X-Forwarded-For is ignored when the peer is not a trusted proxy", () => {
  assert.equal(resolveClientIp("198.51.100.7", "203.0.113.1", none), "198.51.100.7");
  assert.equal(resolveClientIp("198.51.100.7", "203.0.113.1", proxies), "198.51.100.7");
});

test("a forged entry in front of the real one is not used", () => {
  assert.equal(resolveClientIp("127.0.0.1", "1.1.1.1, 203.0.113.9", proxies), "203.0.113.9");
});

test("trusted hops are skipped from the right", () => {
  assert.equal(
    resolveClientIp("::ffff:127.0.0.1", "6.6.6.6, 203.0.113.9, 192.0.2.3", proxies),
    "203.0.113.9",
  );
  assert.equal(resolveClientIp("2001:db8:1::5", "2001:db8:ff::1", proxies), "2001:db8:ff::1");
});

test("an unreadable entry ends the walk at the last trusted hop", () => {
  assert.equal(resolveClientIp("127.0.0.1", "203.0.113.9, <script>", proxies), "127.0.0.1");
  assert.equal(resolveClientIp("127.0.0.1", undefined, proxies), "127.0.0.1");
});

test("a typo in TRUSTED_PROXIES is an error", () => {
  for (const bad of ["proxy.local", "10.0.0.0/33", "10.0.0.0/", "10.0.0.0/8/8"]) {
    assert.throws(() => parseTrustedProxies(bad), /TRUSTED_PROXIES/, bad);
  }
});

test("addresses are normalized", () => {
  assert.equal(normalizeIp("[2001:DB8::1]:443"), "2001:db8::1");
  assert.equal(normalizeIp("192.0.2.1:5000"), "192.0.2.1");
  assert.equal(normalizeIp("unknown"), null);
});

test("an IPv6 /64 shares one bucket", () => {
  assert.equal(rateLimitBucket("2001:db8::1"), rateLimitBucket("2001:db8:0:0:ffff::2"));
  assert.notEqual(rateLimitBucket("2001:db8:0:1::1"), rateLimitBucket("2001:db8::1"));
  assert.equal(rateLimitBucket("192.0.2.1"), "192.0.2.1");
});
