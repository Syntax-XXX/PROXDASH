import "server-only";
import { trustedProxies } from "@/lib/net/peer";

/**
 * Server-side environment access. Fails fast with an actionable message rather
 * than letting a missing secret surface later as a confusing runtime error.
 */

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) {
    throw new Error(
      `Missing required environment variable ${name}. See .env.example for setup instructions.`,
    );
  }
  return value;
}

function int(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const env = {
  get databaseUrl() {
    return required("DATABASE_URL");
  },
  get encryptionKey() {
    return required("APP_ENCRYPTION_KEY");
  },
  /** Key in use before the last rotation; only used to read old values. */
  get previousEncryptionKey() {
    return process.env.APP_ENCRYPTION_KEY_PREVIOUS || undefined;
  },
  get appUrl() {
    return process.env.APP_URL ?? "http://localhost:3000";
  },
  get isProduction() {
    return process.env.NODE_ENV === "production";
  },
  bootstrapAdmin: {
    get email() {
      return process.env.BOOTSTRAP_ADMIN_EMAIL ?? "admin@example.com";
    },
    get password() {
      return process.env.BOOTSTRAP_ADMIN_PASSWORD ?? "";
    },
  },
  metrics: {
    get pollIntervalSeconds() {
      return int("METRICS_POLL_INTERVAL_SECONDS", 30);
    },
    get retentionDays() {
      return int("METRICS_RETENTION_DAYS", 30);
    },
    get embeddedPollerEnabled() {
      return process.env.ENABLE_EMBEDDED_POLLER === "1";
    },
  },
} as const;

/**
 * Called once at start. A missing or malformed value stops the server with one
 * clear message instead of failing on the first request that needs it.
 */
export function checkEnvironment(): void {
  void env.databaseUrl;
  trustedProxies();
  const key = env.encryptionKey.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(key)) {
    console.warn(
      "[env] APP_ENCRYPTION_KEY is not a 32-byte hex key. It still works, but a short " +
        "passphrase is easy to guess from a database dump. See README, Rotating the key.",
    );
  }
}
