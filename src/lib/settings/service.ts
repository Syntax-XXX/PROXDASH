import "server-only";
import { query } from "@/lib/db/pool";
import { env } from "@/lib/env";

/**
 * Application settings.
 *
 * Stored as key/value rows so a new setting needs no migration. Each read
 * falls back to the environment, which keeps deployment defaults and runtime
 * overrides in one place.
 */

export interface AppSettings {
  retentionDays: number;
  defaultPollIntervalSeconds: number;
  defaultTimeRange: "15m" | "1h" | "6h" | "24h" | "7d" | "30d";
  alertEvaluationEnabled: boolean;
}

const SETTINGS_KEY = "metrics";

function defaults(): AppSettings {
  return {
    retentionDays: env.metrics.retentionDays,
    defaultPollIntervalSeconds: env.metrics.pollIntervalSeconds,
    defaultTimeRange: "6h",
    alertEvaluationEnabled: true,
  };
}

export async function getSettings(): Promise<AppSettings> {
  const rows = await query<{ value: Partial<AppSettings> }>(
    `select value from app_settings where key = $1`,
    [SETTINGS_KEY],
  );
  const stored = rows[0]?.value;
  if (!stored) return defaults();
  return { ...defaults(), ...stored };
}

export async function updateSettings(
  input: Partial<AppSettings>,
  userId: string,
): Promise<AppSettings> {
  const next = { ...(await getSettings()), ...input };
  await query(
    `insert into app_settings (key, value, updated_by)
     values ($1, $2, $3)
     on conflict (key) do update
       set value = excluded.value, updated_at = now(), updated_by = excluded.updated_by`,
    [SETTINGS_KEY, JSON.stringify(next), userId],
  );
  return next;
}
