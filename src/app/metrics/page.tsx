import type { Metadata } from "next";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { MetricsExplorer } from "./metrics-explorer";
import { enabledModuleIds, listInstances } from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";

export const metadata: Metadata = { title: "Historical metrics" };
export const dynamic = "force-dynamic";

/** Historical metrics explorer. */
export default async function MetricsPage({
  searchParams,
}: {
  searchParams: Promise<{ metric?: string; kind?: string; instance?: string }>;
}) {
  await requirePageUser();
  const [params, instances, moduleIds] = await Promise.all([
    searchParams,
    listInstances(),
    enabledModuleIds(),
  ]);

  // Every enabled module is listed, including those that declare no unsupported
  // metrics (empty array), so the explorer can tell "no module can ever supply
  // this" from "some module might".
  const unsupportedByModule = Object.fromEntries(
    moduleIds.map((id) => [id, getModule(id)?.manifest.unsupportedMetrics ?? []]),
  );

  return (
    <PageShell
      title="Historical metrics"
      description="Query stored time-series data across every connected service."
    >
      <MetricsExplorer
        instances={instances.map((i) => ({ id: i.id, name: i.name }))}
        unsupportedByModule={unsupportedByModule}
        initialMetric={params.metric}
        initialKind={params.kind}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
