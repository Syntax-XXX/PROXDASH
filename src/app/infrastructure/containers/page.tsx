import type { Metadata } from "next";
import { PageShell } from "@/components/layout/page-shell";
import { ResourceTable } from "@/components/resources/resource-table";

export const metadata: Metadata = { title: "Containers" };
export const dynamic = "force-dynamic";

export default async function ContainersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; instance?: string }>;
}) {
  const params = await searchParams;
  return (
    <PageShell title="Containers" description="LXC containers and other lightweight guests.">
      <ResourceTable
        kind="container"
        emptyTitle="No containers reported yet"
        emptyDescription="Containers appear here once an integration that reports them has collected data."
        initialSearch={params.q}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
