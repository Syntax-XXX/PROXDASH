import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import {
  deleteDashboard,
  updateDashboard,
  type DashboardLayout,
} from "@/lib/dashboards/service";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  layout: z
    .object({
      widgets: z.array(
        z.object({
          id: z.string().min(1).max(64),
          type: z.string().min(1).max(64),
          title: z.string().max(120).optional(),
          w: z.number().int().min(1).max(12),
          h: z.number().int().min(1).max(12),
          x: z.number().int().min(0).max(12),
          y: z.number().int().min(0).max(200),
          config: z.record(z.string(), z.unknown()).default({}),
        }),
      ),
      columns: z.number().int().min(1).max(12).optional(),
    })
    .optional(),
});

export const PATCH = withAuth<[Params]>(
  { permission: "dashboard:write" },
  async (request, ctx, { params }) => {
    const { id } = await params;
    const input = await parseJson(request, patchSchema);
    const dashboard = await updateDashboard(ctx.user.id, id, {
      name: input.name,
      layout: input.layout as DashboardLayout | undefined,
    });
    return NextResponse.json({
      dashboard: {
        id: dashboard.id,
        name: dashboard.name,
        isDefault: dashboard.is_default,
        layout: dashboard.layout,
      },
    });
  },
);

export const DELETE = withAuth<[Params]>(
  { permission: "dashboard:write" },
  async (_r, ctx, { params }) => {
    const { id } = await params;
    await deleteDashboard(ctx.user.id, id);
    await recordAudit({
      userId: ctx.user.id,
      actorEmail: ctx.user.email,
      action: "dashboard.deleted",
      targetType: "dashboard",
      targetId: id,
    });
    return NextResponse.json({ ok: true });
  },
);
