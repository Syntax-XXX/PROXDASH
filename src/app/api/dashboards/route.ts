import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import {
  createDashboard,
  listDashboards,
  updateDashboard,
  type DashboardLayout,
} from "@/lib/dashboards/service";
import { recordAudit } from "@/lib/audit/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuth({ permission: "dashboard:read" }, async (_r, ctx) => {
  const dashboards = await listDashboards(ctx.user.id);
  return NextResponse.json({
    dashboards: dashboards.map((d) => ({
      id: d.id,
      name: d.name,
      isDefault: d.is_default,
      layout: d.layout,
      updatedAt: d.updated_at.toISOString(),
    })),
  });
});

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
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

export const POST = withAuth({ permission: "dashboard:write" }, async (request, ctx) => {
  const input = await parseJson(request, createSchema);
  const dashboard = await createDashboard(ctx.user.id, {
    name: input.name,
    layout: input.layout as DashboardLayout | undefined,
  });
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "dashboard.created",
    targetType: "dashboard",
    targetId: dashboard.id,
    metadata: { name: dashboard.name },
  });
  return NextResponse.json(
    {
      dashboard: {
        id: dashboard.id,
        name: dashboard.name,
        isDefault: dashboard.is_default,
        layout: dashboard.layout,
      },
    },
    { status: 201 },
  );
});

export const PATCH = withAuth({ permission: "dashboard:write" }, async (request, ctx) => {
  const body = await parseJson(
    request,
    z.object({
      id: z.string().uuid(),
      name: z.string().trim().min(1).max(80).optional(),
      layout: createSchema.shape.layout,
    }),
  );
  const dashboard = await updateDashboard(ctx.user.id, body.id, {
    name: body.name,
    layout: body.layout as DashboardLayout | undefined,
  });
  return NextResponse.json({
    dashboard: {
      id: dashboard.id,
      name: dashboard.name,
      isDefault: dashboard.is_default,
      layout: dashboard.layout,
    },
  });
});
