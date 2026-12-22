import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/lib/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    // Only `migrate`, `push` and `studio` connect; `generate` works without it.
    url: process.env.DATABASE_URL ?? "",
  },
  strict: true,
  verbose: true,
});
