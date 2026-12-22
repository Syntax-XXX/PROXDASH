import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/handler";
import { readSnapshots } from "@/lib/metrics/store";
import { listInstances } from "@/lib/modules/integrations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Command palette search.
 *
 * Matches monitored resources by name or id, plus configured integrations.
 * Results are capped so a broad query cannot return the whole inventory.
 */
export const GET = withAuth({ permission: "dashboard:read" }, async (request) => {
  const url = new URL(request.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  if (q.length < 2) return NextResponse.json({ results: [] });

  const [snapshots, instances] = await Promise.all([
    readSnapshots({ search: q, limit: 12 }),
    listInstances(),
  ]);

  const kindToHref: Record<string, string> = {
    node: "/infrastructure/nodes",
    vm: "/infrastructure/virtual-machines",
    container: "/infrastructure/containers",
    storage: "/infrastructure/storage",
  };

  const results = [
    ...snapshots.rows.map((row) => ({
      id: `res:${row.id}`,
      kind: row.kind as "node" | "vm" | "container" | "storage",
      label: row.name,
      description: `${row.integration_name} · ${row.scope_id}`,
      href: `${kindToHref[row.kind] ?? "/"}?q=${encodeURIComponent(row.name)}&instance=${row.integration_instance_id}`,
    })),
    ...instances
      .filter((i) => i.name.toLowerCase().includes(q.toLowerCase()))
      .slice(0, 5)
      .map((i) => ({
        id: `int:${i.id}`,
        kind: "integration" as const,
        label: i.name,
        description: i.module_id,
        href: `/integrations/${i.id}`,
      })),
  ];

  return NextResponse.json({ results: results.slice(0, 15) });
});
