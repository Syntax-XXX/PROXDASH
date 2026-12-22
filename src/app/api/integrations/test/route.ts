import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { ValidationError } from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";
import type { ProviderContext, ProviderLogger } from "@/lib/modules/types";

export const runtime = "nodejs";

const logger: ProviderLogger = {
  debug: (m, meta) => console.debug(`[integration:test] ${m}`, meta ?? ""),
  info: (m, meta) => console.info(`[integration:test] ${m}`, meta ?? ""),
  warn: (m, meta) => console.warn(`[integration:test] ${m}`, meta ?? ""),
  error: (m, meta) => console.error(`[integration:test] ${m}`, meta ?? ""),
};

const schema = z.object({
  moduleId: z.string().min(1).max(64),
  config: z.record(z.string(), z.unknown()).default({}),
  credentials: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Test an unsaved connection.
 *
 * Credentials arrive in the request body and are used for this single call
 * only; they are never logged and never persisted.
 */
export const POST = withAuth({ permission: "integration:write" }, async (request) => {
  const input = await parseJson(request, schema);
  const mod = getModule(input.moduleId);
  if (!mod) throw new ValidationError({ moduleId: "Unknown integration module." });

  const validation = mod.validateConfig({
    config: input.config,
    credentials: input.credentials,
  });
  if (!validation.ok) {
    return NextResponse.json(
      { ok: false, status: "misconfigured", fieldErrors: validation.errors },
      { status: 422 },
    );
  }

  const ctx: ProviderContext = {
    instanceId: "test",
    instanceName: "Connection test",
    config: validation.config ?? input.config,
    credentials: input.credentials,
    logger,
  };
  const health = await mod.testConnection(ctx);
  return NextResponse.json({ ok: health.status === "healthy", ...health });
});
