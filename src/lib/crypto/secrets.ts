import "server-only";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { env } from "@/lib/env";

/**
 * Credential encryption at rest.
 *
 * Integration secrets (API tokens, passwords, SSH keys) are encrypted with
 * AES-256-GCM before they touch the database. The key lives only in the
 * process environment, never in the database or the repository, so a database
 * dump alone does not disclose credentials.
 *
 * Wire format: `v1.<iv-b64>.<authTag-b64>.<ciphertext-b64>`
 */

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;
const VERSION = "v1";

function toKey(value: string): Buffer {
  const raw = value.trim();
  // Accept 64 hex chars (openssl rand -hex 32) or any passphrase, which we
  // hash to exactly 32 bytes.
  const buf = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, "hex")
    : createHash("sha256").update(raw).digest();
  return buf;
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, toKey(env.encryptionKey), iv);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString("base64"),
    tag.toString("base64"),
    ciphertext.toString("base64"),
  ].join(".");
}

/** The value was encrypted with a key this process does not have, or is damaged. */
export class DecryptionError extends Error {
  constructor() {
    super(
      "Stored credentials could not be decrypted. Check APP_ENCRYPTION_KEY, or enter them again.",
    );
    this.name = "DecryptionError";
  }
}

function decryptWith(key: Buffer, payload: string): string {
  const parts = payload.split(".");
  if (parts.length !== 4 || parts[0] !== VERSION) throw new DecryptionError();
  const [iv, tag, data] = parts.slice(1).map((part) => Buffer.from(part, "base64"));
  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: 16 });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
  } catch {
    throw new DecryptionError();
  }
}

export function decryptSecret(payload: string): string {
  try {
    return decryptWith(toKey(env.encryptionKey), payload);
  } catch (err) {
    const previous = env.previousEncryptionKey;
    if (!previous) throw err;
    return decryptWith(toKey(previous), payload);
  }
}

/** The same secret under the current key, or null when it already uses it. */
export function reencryptSecret(payload: string): string | null {
  try {
    decryptWith(toKey(env.encryptionKey), payload);
    return null;
  } catch {
    return encryptSecret(decryptSecret(payload));
  }
}

/** Encrypt an arbitrary JSON-serializable credential object. */
export function encryptJson(value: unknown): string {
  return encryptSecret(JSON.stringify(value));
}

export function decryptJson<T>(payload: string): T {
  return JSON.parse(decryptSecret(payload)) as T;
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/** Hash a session token for storage. Tokens are never stored in plaintext. */
export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
