import { NextResponse } from "next/server";
import { query } from "@/lib/db/pool";
import { env } from "@/lib/env";
import { pollerStatus } from "@/lib/metrics/poller";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TIMEOUT_MS = 3_000;

/**
 * Health check for a monitor, reverse proxy, or container runtime.
 *
 * Public, so it says nothing beyond "works or not". 503 means the database does
 * not answer. A collection problem is reported but does not fail the check: a
 * restart would not fix an unreachable Proxmox host.
 */
export async function GET() {
  let timer: NodeJS.Timeout | undefined;
  const database = await Promise.race([
    query(`select 1`).then(
      () => true,
      () => false,
    ),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), TIMEOUT_MS);
    }),
  ]);
  clearTimeout(timer);
  const poller = !env.metrics.embeddedPollerEnabled
    ? "disabled"
    : pollerStatus().lastError
      ? "failing"
      : "ok";
  return NextResponse.json(
    { status: database ? "ok" : "error", database: database ? "ok" : "error", poller },
    { status: database ? 200 : 503 },
  );
}
