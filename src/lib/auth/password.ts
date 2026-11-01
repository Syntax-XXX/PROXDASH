import "server-only";
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCb) as (
  password: string | Buffer,
  salt: string | Buffer,
  keylen: number,
) => Promise<Buffer>;

/**
 * Password hashing with scrypt.
 *
 * scrypt is memory-hard and available in the Node standard library, so no
 * native dependency is required. Format: `scrypt$N$r$p$salt$hash`.
 */

/** Minimum accepted password length, enforced at every entry point. */
export const PASSWORD_MIN_LENGTH = 10;

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const derived = await scrypt(password, salt, KEYLEN);
  return ["scrypt", N, R, P, salt.toString("base64"), derived.toString("base64")].join(
    "$",
  );
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, , , , saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, "base64");
  const derived = await scrypt(password, Buffer.from(saltB64, "base64"), expected.length);
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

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
