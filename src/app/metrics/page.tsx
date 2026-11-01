import type { Metadata } from "next";
import { PageShell } from "@/components/layout/page-shell";
import { MetricsExplorer } from "./metrics-explorer";
import { listInstances } from "@/lib/modules/integrations";

export const metadata: Metadata = { title: "Historical metrics" };
export const dynamic = "force-dynamic";

/** Historical metrics explorer. */
export default async function MetricsPage({
  searchParams,
}: {
  searchParams: Promise<{ metric?: string; kind?: string; instance?: string }>;
}) {
  const [params, instances] = await Promise.all([searchParams, listInstances()]);

  return (
    <PageShell
      title="Historical metrics"
      description="Query stored time-series data across every connected service."
    >
      <MetricsExplorer
        instances={instances.map((i) => ({ id: i.id, name: i.name }))}
        initialMetric={params.metric}
        initialKind={params.kind}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
