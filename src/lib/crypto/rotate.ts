import "server-only";
import { query } from "@/lib/db/pool";
import { reencryptSecret } from "./secrets";

/**
 * Moves stored credentials to the current key.
 *
 * Runs at start while `APP_ENCRYPTION_KEY_PREVIOUS` is set. Once it reports
 * nothing left to do, the old key can be removed from the environment.
 */
export async function rotateStoredSecrets(): Promise<{ rotated: number; unreadable: number }> {
  let rotated = 0;
  let unreadable = 0;
  for (const table of ["integration_instances", "notification_channels"] as const) {
    const rows = await query<{ id: string; credentials_encrypted: string }>(
      `select id, credentials_encrypted from ${table} where credentials_encrypted is not null`,
    );
    for (const row of rows) {
      let next: string | null;
      try {
        next = reencryptSecret(row.credentials_encrypted);
      } catch {
        unreadable += 1;
        console.warn(`[crypto] ${table} ${row.id}: neither key decrypts the stored credentials.`);
        continue;
      }
      if (!next) continue;
      // Skip the row if someone saved new credentials in the meantime.
      const updated = await query<{ id: string }>(
        `update ${table} set credentials_encrypted = $2
          where id = $1 and credentials_encrypted = $3 returning id`,
        [row.id, next, row.credentials_encrypted],
      );
      rotated += updated.length;
    }
  }
  return { rotated, unreadable };
}
