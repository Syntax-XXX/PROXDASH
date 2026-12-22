import "server-only";
import { query } from "@/lib/db/pool";
import { hashPassword } from "@/lib/auth/password";
import { rotateStoredSecrets } from "@/lib/crypto/rotate";
import { env } from "@/lib/env";
import { syncModuleRegistry } from "@/lib/modules/integrations";

/**
 * First-run bootstrap.
 *
 * Creates the admin account from the environment when the users table is
 * empty, and ensures every registered module has a registry row. Safe to call
 * on every request: the work is a single indexed count after the first run.
 */

declare global {
  var __infraBootstrapped: Promise<boolean> | undefined;
}

export async function ensureBootstrapped(): Promise<void> {
  // Concurrent first requests wait for the same run instead of racing past it.
  const run = (globalThis.__infraBootstrapped ??= bootstrap());
  // Allow a retry on the next request if the database was not ready yet.
  if (!(await run) && globalThis.__infraBootstrapped === run) {
    globalThis.__infraBootstrapped = undefined;
  }
}

/** True once there is an account to sign in with. */
export async function hasUsers(): Promise<boolean> {
  const rows = await query<{ present: boolean }>(`select exists(select 1 from users) as present`);
  return rows[0]?.present ?? false;
}

async function bootstrap(): Promise<boolean> {
  try {
    await syncModuleRegistry();
    if (env.previousEncryptionKey) {
      const { rotated, unreadable } = await rotateStoredSecrets();
      console.info(
        `[crypto] key rotation: ${rotated} re-encrypted, ${unreadable} unreadable.` +
          (unreadable === 0 ? " APP_ENCRYPTION_KEY_PREVIOUS can be removed." : ""),
      );
    }

    if (await hasUsers()) return true;

    const email = env.bootstrapAdmin.email;
    const password = env.bootstrapAdmin.password;
    if (!password) {
      console.warn(
        "[bootstrap] No users exist and BOOTSTRAP_ADMIN_PASSWORD is not set. " +
          "Set it in .env and restart to create the first administrator.",
      );
      return true;
    }
    if (password.length < 10) {
      console.warn(
        "[bootstrap] BOOTSTRAP_ADMIN_PASSWORD is shorter than 10 characters. " +
          "Refusing to create the administrator with a weak password.",
      );
      return true;
    }

    await query(
      `insert into users (email, name, password_hash, role)
       values ($1, $2, $3, 'admin')
       on conflict do nothing`,
      [email, "Administrator", await hashPassword(password)],
    );
    console.info(`[bootstrap] Created the initial administrator account: ${email}`);
    return true;
  } catch (err) {
    console.error(
      "[bootstrap] failed:",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}
