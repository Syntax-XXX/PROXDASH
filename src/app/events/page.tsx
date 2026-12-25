import type { Metadata } from "next";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { EventsClient } from "./events-client";
import { listInstances } from "@/lib/modules/integrations";

export const metadata: Metadata = { title: "Events" };
export const dynamic = "force-dynamic";

/** Event feed page. */
export default async function EventsPage() {
  await requirePageUser();
  const instances = await listInstances();
  return (
    <PageShell
      title="Events"
      description="Integration failures and recoveries, alert transitions, and system activity."
    >
      <EventsClient
        instances={instances.map((i) => ({ id: i.id, name: i.name }))}
      />
    </PageShell>
  );
}
