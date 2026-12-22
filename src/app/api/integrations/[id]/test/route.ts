import { NextResponse } from "next/server";
import { z } from "zod";
import { readJson, withAuth } from "@/lib/api/handler";
import {
  buildProviderContext,
  getInstance,
  NotFoundError,
  recordHealth,
  resolveSettings,
} from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const schema = z
  .object({
    config: z.record(z.string(), z.unknown()).optional(),
    credentials: z.record(z.string(), z.unknown()).optional(),
  })
  .nullable();

/**
 * Test a saved connection.
 *
 * Without a body it tests what is stored and records the resulting health. With
 * a body it tests the submitted form on top of the stored settings and records
 * nothing, because those settings are not in use yet.
 */
export const POST = withAuth<[Params]>(
  { permission: "integration:write" },
  async (request, _ctx, { params }) => {
    const { id } = await params;
    const row = await getInstance(id);
    if (!row) throw new NotFoundError("Integration not found.");
    const mod = getModule(row.module_id);
    if (!mod) {
      return NextResponse.json(
        {
          ok: false,
          status: "misconfigured",
          message: `Module "${row.module_id}" is not registered in this build.`,
        },
        { status: 400 },
      );
    }
    const input = schema.parse(await readJson(request));
    const unsaved = input?.config || input?.credentials ? await resolveSettings(row, input) : null;
    const ctx = unsaved
      ? await buildProviderContext(row, { overrides: unsaved })
      : await buildProviderContext(row);
    const health = await mod.testConnection(ctx);
    if (!unsaved) await recordHealth(id, health);
    return NextResponse.json({ ok: health.status === "healthy", ...health });
  },
);
