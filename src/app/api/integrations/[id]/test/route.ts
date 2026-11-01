import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/handler";
import {
  buildProviderContext,
  getInstance,
  NotFoundError,
  recordHealth,
} from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

/** Re-test a saved connection and persist the resulting health state. */
export const POST = withAuth<[Params]>(
  { permission: "integration:write" },
  async (_r, _ctx, { params }) => {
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
    const ctx = await buildProviderContext(row);
    const health = await mod.testConnection(ctx);
    await recordHealth(id, health);
    return NextResponse.json({ ok: health.status === "healthy", ...health });
  },
);
