import "server-only";
import { Pool, type PoolClient } from "pg";

/**
 * Single shared connection pool. Next.js hot-reloads modules in development,
 * so the pool is cached on `globalThis` to avoid leaking connections.
 */

declare global {
  var __infraPgPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!globalThis.__infraPgPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("DATABASE_URL is not set. See .env.example.");
    }
    const pool = new Pool({
      connectionString,
      max: Number(process.env.PG_POOL_MAX ?? 10),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      application_name: "infra-dashboard",
    });
    // A pool-level error must not take the process down.
    pool.on("error", (err) => {
      console.error("[db] idle client error:", err.message);
    });
    globalThis.__infraPgPool = pool;
  }
  return globalThis.__infraPgPool;
}

/** Search text is meant literally, so `_` and `%` lose their meaning. */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, "\\$&");
}

export async function query<T>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await getPool().query(text, params as never[]);
  return result.rows as T[];
}

/** Run several statements atomically. */
export async function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await run(client);
    await client.query("commit");
    client.release();
    return result;
  } catch (err) {
    // A connection whose rollback fails is in an unknown state: discard it.
    const broken = await client.query("rollback").then(
      () => false,
      () => true,
    );
    client.release(broken);
    throw err;
  }
}
