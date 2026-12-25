import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { IntegrationDetailClient } from "./integration-detail-client";
import {
  getInstance,
  getInstanceCredentials,
  toPublic,
} from "@/lib/modules/integrations";
import { getModule } from "@/lib/modules/registry";
import { readSnapshots } from "@/lib/metrics/store";
import { readEvents } from "@/lib/events/service";

export const metadata: Metadata = { title: "Integration" };
export const dynamic = "force-dynamic";

/** Detail page for one configured connection. */
export default async function IntegrationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePageUser();
  const { id } = await params;
  // Anything else is a mistyped address; PostgreSQL would reject it as an error.
  const row = /^[0-9a-f-]{36}$/i.test(id) ? await getInstance(id) : null;
  if (!row) notFound();

  const mod = getModule(row.module_id);
  const publicRow = toPublic(row, await getInstanceCredentials(row.id));
  const [snapshots, events] = await Promise.all([
    readSnapshots({ integrationInstanceIds: [row.id], limit: 200 }),
    readEvents({ integrationInstanceIds: [row.id], limit: 20 }),
  ]);

  return (
    <PageShell
      title={publicRow.name}
      description={`${publicRow.moduleName} connection · ${mod?.manifest.description ?? ""}`}
    >
      <IntegrationDetailClient
        detail={{
          id: publicRow.id,
          moduleId: publicRow.moduleId,
          moduleName: publicRow.moduleName,
          moduleDescription: mod?.manifest.description ?? "",
          name: publicRow.name,
          enabled: publicRow.enabled,
          config: publicRow.config,
          credentialsSet: publicRow.credentialsSet,
          healthStatus: publicRow.healthStatus,
          healthMessage: publicRow.healthMessage,
          healthCheckedAt: publicRow.healthCheckedAt,
          lastPolledAt: publicRow.lastPolledAt,
          lastPollError: publicRow.lastPollError,
          pollIntervalSeconds: publicRow.pollIntervalSeconds,
          configFields: mod?.manifest.configFields ?? [],
          credentialFields: mod?.manifest.credentialFields ?? [],
          resources: snapshots.rows.map((r) => ({
            id: r.id,
            kind: r.kind,
            name: r.name,
            status: r.status,
            scopeId: r.scope_id,
          })),
          recentEvents: events.rows.map((e) => ({
            id: e.id,
            severity: e.severity,
            title: e.title,
            message: e.message,
            occurredAt: e.occurred_at.toISOString(),
          })),
        }}
      />
    </PageShell>
  );
}
