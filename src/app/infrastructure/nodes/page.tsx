import type { Metadata } from "next";
import { PageShell } from "@/components/layout/page-shell";
import { ResourceTable } from "@/components/resources/resource-table";

export const metadata: Metadata = { title: "Nodes" };
export const dynamic = "force-dynamic";

export default async function NodesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; instance?: string }>;
}) {
  const params = await searchParams;
  return (
    <PageShell title="Nodes" description="Physical and virtual hosts reported by your integrations.">
      <ResourceTable
        kind="node"
        emptyTitle="No nodes reported yet"
        emptyDescription="Connect an integration under Integrations → Add Integration. Node metrics appear after the first collection cycle."
        initialSearch={params.q}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
