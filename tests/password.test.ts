import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import test from "node:test";
import { DUMMY_HASH, hashPassword, needsRehash, verifyPassword } from "../src/lib/auth/password";

test("a password verifies only against its own hash", async () => {
  const hash = await hashPassword("correct horse");
  assert.equal(await verifyPassword("correct horse", hash), true);
  assert.equal(await verifyPassword("wrong horse", hash), false);
  assert.equal(needsRehash(hash), false);
});

test("hashes written by the previous version still work and are upgraded", async () => {
  const salt = Buffer.alloc(16, 7);
  const old = ["scrypt", 16384, 8, 1, salt.toString("base64"), scryptSync("old password", salt, 64).toString("base64")].join("$");
  assert.equal(await verifyPassword("old password", old), true);
  assert.equal(needsRehash(old), true);
});

test("a damaged or empty hash never matches", async () => {
  for (const bad of ["", "x", "scrypt$16384$8$5$AAAA$", "scrypt$0$8$1$AAAA$AAAA", DUMMY_HASH]) {
    assert.equal(await verifyPassword("", bad), false);
  }
});

test("more verifications than slots all finish", async () => {
  const results = await Promise.all(
    Array.from({ length: 6 }, (_, i) => verifyPassword("x", DUMMY_HASH, i)),
  );
  assert.deepEqual(results, Array(6).fill(false));
});
