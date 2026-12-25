import type { Metadata } from "next";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { AlertsClient } from "./alerts-client";
import { listInstances } from "@/lib/modules/integrations";

export const metadata: Metadata = { title: "Alerts" };
export const dynamic = "force-dynamic";

/** Alerts page: firing alerts and the generic rule engine. */
export default async function AlertsPage() {
  await requirePageUser();
  const instances = await listInstances();
  return (
    <PageShell
      title="Alerts"
      description="Threshold and availability rules, evaluated after every collection cycle."
    >
      <AlertsClient instances={instances.map((i) => ({ id: i.id, name: i.name }))} />
    </PageShell>
  );
}
