import "server-only";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
  options: { N: number; r: number; p: number; maxmem: number },
) => Promise<Buffer>;

/**
 * Password hashing with scrypt.
 *
 * scrypt is memory-hard and available in the Node standard library, so no
 * native dependency is required. Format: `scrypt$N$r$p$salt$hash`. The cost is
 * read back from the stored value, so it can be raised without a migration;
 * `needsRehash` tells the sign-in route to upgrade an old hash.
 */

/** Minimum accepted password length, enforced at every entry point. */
export const PASSWORD_MIN_LENGTH = 10;

/** OWASP minimum for 16 MiB of memory. */
const N = 16384;
const R = 8;
const P = 5;
const KEYLEN = 64;

/**
 * scrypt runs on the same four threads as DNS lookups and file access. Two at a
 * time leaves room for the poller during a flood of sign-ins. Lower priority
 * values go first, so addresses that keep failing wait behind everyone else.
 */
const MAX_CONCURRENT = 2;
let active = 0;
const waiting: Array<{ priority: number; start: () => void }> = [];

async function derive(
  password: string,
  salt: Buffer,
  keylen: number,
  cost: { N: number; r: number; p: number },
  priority: number,
): Promise<Buffer> {
  if (active >= MAX_CONCURRENT) {
    await new Promise<void>((start) => waiting.push({ priority, start }));
  } else {
    active += 1;
  }
  try {
    return await scrypt(password, salt, keylen, { ...cost, maxmem: 256 * cost.N * cost.r });
  } finally {
    let next = -1;
    for (let i = 0; i < waiting.length; i += 1) {
      if (next === -1 || waiting[i].priority < waiting[next].priority) next = i;
    }
    // Hand the slot over directly instead of releasing it in between.
    if (next === -1) active -= 1;
    else waiting.splice(next, 1)[0].start();
  }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await derive(password, salt, KEYLEN, { N, r: R, p: P }, 0);
  return ["scrypt", N, R, P, salt.toString("base64"), derived.toString("base64")].join("$");
}

function parseHash(stored: string) {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return null;
  const [cost, r, p] = parts.slice(1, 4).map(Number);
  if (![cost, r, p].every((n) => Number.isInteger(n) && n > 0)) return null;
  const hash = Buffer.from(parts[5], "base64");
  if (hash.length < 16) return null;
  return { N: cost, r, p, salt: Buffer.from(parts[4], "base64"), hash };
}

export async function verifyPassword(
  password: string,
  stored: string,
  priority = 0,
): Promise<boolean> {
  const parsed = parseHash(stored);
  if (!parsed) return false;
  const { hash, salt, ...cost } = parsed;
  return timingSafeEqual(await derive(password, salt, hash.length, cost, priority), hash);
}

export function needsRehash(stored: string): boolean {
  const parsed = parseHash(stored);
  return !parsed || parsed.N !== N || parsed.r !== R || parsed.p !== P;
}

/** Checked for unknown accounts, so they take as long as a wrong password. */
export const DUMMY_HASH = ["scrypt", N, R, P, "A".repeat(24), "A".repeat(88)].join("$");

/* ------------------------------------------------------------------------- */
/* Roles                                                                      */
/* ------------------------------------------------------------------------- */

export const ROLES = ["admin", "operator", "viewer"] as const;
export type Role = (typeof ROLES)[number];

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * Permission matrix. The core checks permissions, not roles, so a new role can
 * be added here without touching call sites.
 */
export const PERMISSIONS = [
  "dashboard:read",
  "dashboard:write",
  "integration:read",
  "integration:write",
  "alert:read",
  "alert:write",
  "settings:read",
  "settings:write",
  "user:read",
  "user:write",
  "audit:read",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  admin: PERMISSIONS,
  operator: [
    "dashboard:read",
    "dashboard:write",
    "integration:read",
    "integration:write",
    "alert:read",
    "alert:write",
    "settings:read",
    "settings:write",
  ],
  viewer: [
    "dashboard:read",
    "integration:read",
    "alert:read",
    "settings:read",
  ],
};

export function roleHasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function permissionsForRole(role: Role): readonly Permission[] {
  return ROLE_PERMISSIONS[role];
}
