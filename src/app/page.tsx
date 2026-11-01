import type { Metadata } from "next";
import Link from "next/link";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { DashboardClient } from "@/components/dashboard/dashboard-client";
import { getDefaultDashboard, listDashboards } from "@/lib/dashboards/service";
import { enabledModuleIds } from "@/lib/modules/integrations";
import { widgetsFor } from "@/lib/modules/registry";
import { listModules } from "@/lib/modules/registry";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

/**
 * Overview dashboard.
 *
 * Layouts are per user. Widget availability is derived from the capabilities
 * of enabled modules, so an install with no integrations shows the core
 * widgets plus a prompt to connect a service.
 */
export default async function DashboardPage() {
  const user = await requirePageUser();
  const [dashboards, moduleIds] = await Promise.all([
    listDashboards(user.id),
    enabledModuleIds(),
  ]);

  const active =
    dashboards[0] ?? (await getDefaultDashboard(user.id));
  const all = dashboards.length > 0 ? dashboards : [active];

  // Capabilities present across enabled modules decide which widgets are
  // offered.
  const capabilities = new Set<string>();
  for (const moduleId of moduleIds) {
    const mod = listModules().find((m) => m.manifest.id === moduleId);
    for (const capability of mod?.manifest.capabilities ?? []) {
      capabilities.add(capability);
    }
  }
  // Core widgets that need no capability are always available.
  const availableCapabilities = [...capabilities, "core"];

  const moduleWidgets = widgetsFor(moduleIds).map((widget) => ({
    id: widget.id,
    title: widget.title,
    description: widget.description,
    defaultSize: widget.defaultSize,
    minSize: widget.minSize,
    requiresCapabilities: widget.requiresCapabilities,
    moduleId: widget.id.split(".")[0],
  }));

  return (
    <PageShell
      title="Dashboard"
      description="Live overview of every connected infrastructure service."
    >
      {moduleIds.length === 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-accent/25 bg-accent-muted/50 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium text-text">No integrations installed</p>
            <p className="mt-0.5 text-[11px] text-muted">
              The core dashboard works on its own. Connect a service to start collecting
              metrics — Proxmox VE is available now.
            </p>
          </div>
          <Link
            href="/integrations/new"
            className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground transition-colors hover:bg-accent-hover"
          >
            Add integration
          </Link>
        </div>
      )}

      <DashboardClient
        dashboards={all.map((d) => ({
          id: d.id,
          name: d.name,
          isDefault: d.is_default,
          layout: d.layout,
          updatedAt: d.updated_at.toISOString(),
        }))}
        activeId={active.id}
        moduleWidgets={moduleWidgets}
        availableCapabilities={availableCapabilities}
      />
    </PageShell>
  );
}
