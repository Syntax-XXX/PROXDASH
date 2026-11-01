import { NextResponse } from "next/server";
import { z } from "zod";
import { parseJson, withAuth } from "@/lib/api/handler";
import { getSettings, updateSettings } from "@/lib/settings/service";
import { metricsTableSize } from "@/lib/metrics/store";
import { pollerStatus, runPollCycle } from "@/lib/metrics/poller";
import { recordAudit } from "@/lib/audit/log";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = withAuth({ permission: "settings:read" }, async () => {
  const [settings, size] = await Promise.all([getSettings(), metricsTableSize()]);
  const poller = pollerStatus();
  return NextResponse.json({
    settings,
    storage: { metricsBytes: size.bytes, metricRows: size.rows },
    poller: {
      running: poller.running,
      cycle: poller.cycle,
      lastTickAt: poller.lastTick?.at ?? null,
      lastDurationMs: poller.lastResult?.durationMs ?? null,
      lastError: poller.lastError,
      intervalSeconds: env.metrics.pollIntervalSeconds,
      embedded: true,
    },
  });
});

const schema = z.object({
  retentionDays: z.number().int().min(1).max(3650).optional(),
  defaultPollIntervalSeconds: z.number().int().min(5).max(86400).optional(),
  defaultTimeRange: z.enum(["15m", "1h", "6h", "24h", "7d", "30d"]).optional(),
  alertEvaluationEnabled: z.boolean().optional(),
});

export const PATCH = withAuth({ permission: "settings:write" }, async (request, ctx) => {
  const input = await parseJson(request, schema);
  const settings = await updateSettings(input, ctx.user.id);
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "settings.updated",
    targetType: "app_settings",
    metadata: { fields: Object.keys(input) },
  });
  return NextResponse.json({ settings });
});

/** Manually trigger a collection cycle, used by the "Poll now" button. */
export const POST = withAuth({ permission: "settings:write" }, async (_r, ctx) => {
  const result = await runPollCycle();
  await recordAudit({
    userId: ctx.user.id,
    actorEmail: ctx.user.email,
    action: "metrics.poll_triggered",
    targetType: "poller",
    metadata: { resources: result.results.length },
  });
  return NextResponse.json({ ok: true, cycle: result });
});
