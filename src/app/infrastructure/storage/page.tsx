import type { Metadata } from "next";
import { PageShell } from "@/components/layout/page-shell";
import { ResourceTable } from "@/components/resources/resource-table";

export const metadata: Metadata = { title: "Storage" };
export const dynamic = "force-dynamic";

export default async function StoragePage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; instance?: string }>;
}) {
  const params = await searchParams;
  return (
    <PageShell title="Storage pools" description="Capacity and usage for every storage pool and datastore.">
      <ResourceTable
        kind="storage"
        emptyTitle="No storage reported yet"
        emptyDescription="Storage pools appear here once a storage-capable integration has collected them."
        initialSearch={params.q}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
