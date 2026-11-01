import "server-only";
import { query } from "@/lib/db/pool";
import { hashPassword } from "@/lib/auth/password";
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
  var __infraBootstrapped: boolean | undefined;
}

export async function ensureBootstrapped(): Promise<void> {
  if (globalThis.__infraBootstrapped) return;
  globalThis.__infraBootstrapped = true;

  try {
    await syncModuleRegistry();

    const rows = await query<{ count: string }>(
      `select count(*)::text as count from users`,
    );
    if (Number.parseInt(rows[0]?.count ?? "0", 10) > 0) return;

    const email = env.bootstrapAdmin.email;
    const password = env.bootstrapAdmin.password;
    if (!password) {
      console.warn(
        "[bootstrap] No users exist and BOOTSTRAP_ADMIN_PASSWORD is not set. " +
          "Set it in .env and restart to create the first administrator.",
      );
      return;
    }
    if (password.length < 10) {
      console.warn(
        "[bootstrap] BOOTSTRAP_ADMIN_PASSWORD is shorter than 10 characters. " +
          "Refusing to create the administrator with a weak password.",
      );
      return;
    }

    await query(
      `insert into users (email, name, password_hash, role)
       values ($1, $2, $3, 'admin')
       on conflict do nothing`,
      [email, "Administrator", await hashPassword(password)],
    );
    console.info(`[bootstrap] Created the initial administrator account: ${email}`);
  } catch (err) {
    // Allow a retry on the next request if the database was not ready yet.
    globalThis.__infraBootstrapped = false;
    console.error(
      "[bootstrap] failed:",
      err instanceof Error ? err.message : err,
    );
  }
}
