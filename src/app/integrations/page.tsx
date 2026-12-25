import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Clock, Plus } from "lucide-react";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { Card } from "@/components/ui/card";
import { Badge, StatusDot } from "@/components/ui/badge";
import { ModuleToggle } from "./module-toggle";
import { listInstances, listModuleStates, toPublic, getInstanceCredentials } from "@/lib/modules/integrations";
import { listModules } from "@/lib/modules/registry";
import { formatRelativeTime, statusTone } from "@/lib/utils/format";

export const metadata: Metadata = { title: "Integrations" };
export const dynamic = "force-dynamic";

/**
 * Installed modules and configured connections.
 *
 * Modules are the installed capability packs; instances are the individual
 * connections configured for a module. A module can be installed with zero
 * connections, which is why both are listed separately.
 */
export default async function IntegrationsPage() {
  await requirePageUser();
  const [instances, moduleStates] = await Promise.all([
    listInstances(),
    listModuleStates(),
  ]);
  const publicInstances = await Promise.all(
    instances.map(async (row) => toPublic(row, await getInstanceCredentials(row.id))),
  );
  const manifests = listModules();
  const stateById = new Map(moduleStates.map((m) => [m.id, m]));

  return (
    <PageShell
      title="Integrations"
      description="Install modules, then configure one or more connections for each."
      actions={
        <Link
          href="/integrations/new"
          className="inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          Add integration
        </Link>
      }
    >
      <div className="space-y-6">
        <section>
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-subtle">
            Connections
          </h2>

          {publicInstances.length === 0 ? (
            <Card className="flex flex-col items-center gap-3 border-dashed py-12 text-center">
              <p className="text-[13px] font-medium text-text">No connections configured</p>
              <p className="max-w-md text-[11px] leading-relaxed text-subtle">
                The core dashboard runs without any integrations. Add a Proxmox VE
                connection to begin collecting node, guest, and storage metrics.
              </p>
              <Link
                href="/integrations/new"
                className="mt-1 inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
              >
                <Plus className="h-3.5 w-3.5" />
                Add integration
              </Link>
            </Card>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              {publicInstances.map((instance) => {
                const tone = statusTone(instance.healthStatus);
                return (
                  <Link key={instance.id} href={`/integrations/${instance.id}`}>
                    <Card className="h-full p-4 transition-colors hover:border-border-strong">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <StatusDot
                              tone={
                                tone === "ok"
                                  ? "ok"
                                  : tone === "critical"
                                    ? "critical"
                                    : "warn"
                              }
                              pulse={tone === "ok"}
                            />
                            <p className="truncate text-[13px] font-semibold text-text">
                              {instance.name}
                            </p>
                          </div>
                          <p className="mt-0.5 text-[11px] text-subtle">
                            {instance.moduleName}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <Badge tone={instance.enabled ? "ok" : "neutral"}>
                            {instance.enabled ? "enabled" : "disabled"}
                          </Badge>
                          <span className="text-[10px] capitalize text-subtle">
                            {instance.healthStatus}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 space-y-1.5 border-t border-border-subtle pt-3 text-[11px]">
                        <div className="flex items-center gap-1.5 text-subtle">
                          <Clock className="h-3 w-3" />
                          {instance.lastPolledAt
                            ? `Last collected ${formatRelativeTime(instance.lastPolledAt)}`
                            : "Awaiting first collection"}
                        </div>
                        {instance.lastPollError && (
                          <div className="flex items-start gap-1.5 text-danger">
                            <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                            <span className="line-clamp-2">{instance.lastPollError}</span>
                          </div>
                        )}
                        {!instance.lastPollError && instance.healthMessage && (
                          <div className="flex items-start gap-1.5 text-subtle">
                            <CheckCircle2 className="mt-0.5 h-3 w-3 shrink-0" />
                            <span className="line-clamp-2">{instance.healthMessage}</span>
                          </div>
                        )}
                      </div>
                    </Card>
                  </Link>
                );
              })}
            </div>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-subtle">
            Installed modules
          </h2>
          <Card className="divide-y divide-border-subtle">
            {manifests.map((manifest) => {
              const state = stateById.get(manifest.manifest.id);
              const connectionCount = publicInstances.filter(
                (i) => i.moduleId === manifest.manifest.id,
              ).length;
              return (
                <div
                  key={manifest.manifest.id}
                  className="flex flex-wrap items-start justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[13px] font-medium text-text">
                        {manifest.manifest.name}
                      </p>
                      <Badge tone="neutral">v{manifest.manifest.version}</Badge>
                      <Badge tone="info">{manifest.manifest.category}</Badge>
                      {connectionCount > 0 && (
                        <span className="text-[10px] text-subtle">
                          {connectionCount} connection{connectionCount === 1 ? "" : "s"}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 max-w-2xl text-[11px] leading-relaxed text-subtle">
                      {manifest.manifest.description}
                    </p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {manifest.manifest.capabilities.map((capability) => (
                        <span
                          key={capability}
                          className="rounded border border-border bg-surface-hover px-1.5 py-px text-[9px] uppercase tracking-wide text-subtle"
                        >
                          {capability}
                        </span>
                      ))}
                    </div>
                  </div>

                  <ModuleToggle
                    moduleId={manifest.manifest.id}
                    enabled={state?.enabled ?? false}
                  />
                </div>
              );
            })}
          </Card>
        </section>
      </div>
    </PageShell>
  );
}
