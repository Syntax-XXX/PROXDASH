/**
 * Applies pending database migrations. Used for installs and upgrades.
 *
 * Needs only the production dependencies, unlike `drizzle-kit migrate`, and
 * records its progress in the same table, so both can be mixed. A lock keeps two
 * parallel starts from migrating at the same time. All pending migrations run
 * in one transaction: if one fails, the database stays as it was.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";

const root = new URL("../", import.meta.url);
const envFile = new URL(".env", root);
if (fs.existsSync(envFile)) process.loadEnvFile(fileURLToPath(envFile));

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. See .env.example.");
  process.exit(1);
}

const LOCK_ID = 727_401_336;
const client = new pg.Client({
  connectionString: process.env.DATABASE_URL,
  application_name: "infra-dashboard-migrate",
});

try {
  await client.connect();
  await client.query("select pg_advisory_lock($1)", [LOCK_ID]);
  await migrate(drizzle(client), { migrationsFolder: fileURLToPath(new URL("drizzle", root)) });
  console.log("Database is up to date.");
} catch (err) {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
  console.error("Migration failed, nothing was changed:", cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
