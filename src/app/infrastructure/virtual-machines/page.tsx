import type { Metadata } from "next";
import { PageShell } from "@/components/layout/page-shell";
import { ResourceTable } from "@/components/resources/resource-table";

export const metadata: Metadata = { title: "Virtual Machines" };
export const dynamic = "force-dynamic";

export default async function VirtualMachinesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; instance?: string }>;
}) {
  const params = await searchParams;
  return (
    <PageShell title="Virtual machines" description="Guest virtual machines across every connected hypervisor.">
      <ResourceTable
        kind="vm"
        emptyTitle="No virtual machines reported yet"
        emptyDescription="Virtual machines appear here once a virtualization integration has collected them."
        initialSearch={params.q}
        initialInstance={params.instance}
      />
    </PageShell>
  );
}
