import assert from "node:assert/strict";
import test from "node:test";
import {
  DecryptionError,
  decryptJson,
  encryptJson,
  reencryptSecret,
} from "../src/lib/crypto/secrets";
import { mergeCredentials } from "../src/lib/modules/stored-secrets";

const OLD = "a".repeat(64);
const NEW = "b".repeat(64);
function useKeys(current: string, previous = "") {
  process.env.APP_ENCRYPTION_KEY = current;
  process.env.APP_ENCRYPTION_KEY_PREVIOUS = previous;
}

test("secrets survive a round trip and differ each time", () => {
  useKeys(OLD);
  const payload = encryptJson({ token: "geheim ✓" });
  assert.ok(!payload.includes("geheim"));
  assert.notEqual(payload, encryptJson({ token: "geheim ✓" }));
  assert.deepEqual(decryptJson(payload), { token: "geheim ✓" });
});

test("a changed or truncated value is refused", () => {
  useKeys(OLD);
  const parts = encryptJson({ a: 1 }).split(".");
  const flipped = Buffer.from(parts[3], "base64");
  flipped[0] ^= 1;
  for (const bad of [
    [...parts.slice(0, 3), flipped.toString("base64")].join("."),
    [parts[0], parts[1], parts[2].slice(0, 8), parts[3]].join("."),
    "v2.a.b.c",
    "",
  ]) {
    assert.throws(() => decryptJson(bad), DecryptionError, bad);
  }
});

test("the previous key still reads old values and rotation replaces them", () => {
  useKeys(OLD);
  const old = encryptJson({ a: 1 });
  useKeys(NEW);
  assert.throws(() => decryptJson(old), DecryptionError);
  useKeys(NEW, OLD);
  assert.deepEqual(decryptJson(old), { a: 1 });
  const rotated = reencryptSecret(old);
  assert.ok(rotated);
  assert.equal(reencryptSecret(rotated), null);
  useKeys(NEW);
  assert.deepEqual(decryptJson(rotated), { a: 1 });
});

const fields = [
  { name: "username", label: "User" },
  { name: "token", label: "Token", secret: true },
  { name: "extra", label: "Extra", secret: true },
];

test("an omitted secret is kept while the address stays the same", () => {
  const result = mergeCredentials({
    fields,
    stored: { username: "u", token: "t" },
    submitted: { username: "v" },
    redirected: false,
  });
  assert.deepEqual(result, { ok: true, credentials: { username: "v", token: "t" } });
});

test("a new address requires every stored secret again", () => {
  const stored = { username: "u", token: "t", extra: "e" };
  const redirected = true;
  const missing = mergeCredentials({ fields, stored, submitted: { token: "x" }, redirected });
  assert.equal(missing.ok, false);
  assert.deepEqual(Object.keys(missing.ok ? {} : missing.errors), ["extra"]);
  assert.equal(mergeCredentials({ fields, stored, submitted: undefined, redirected }).ok, false);
  assert.equal(
    mergeCredentials({ fields, stored: { username: "u" }, submitted: {}, redirected }).ok,
    true,
  );
});
