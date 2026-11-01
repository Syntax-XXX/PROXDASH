import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url:
      process.env.DATABASE_URL ??
      "postgres://infra:infra_dev_pw@127.0.0.1:5432/infra_dashboard",
  },
  strict: true,
  verbose: true,
});
