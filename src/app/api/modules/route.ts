import { NextResponse } from "next/server";
import { withAuth } from "@/lib/api/handler";
import { listModuleStates, listInstances } from "@/lib/modules/integrations";
import { moduleManifests } from "@/lib/modules/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Module catalog and install state.
 *
 * The catalog comes from the compiled registry; install state and instance
 * counts come from the database. A module that is registered but has no row
 * yet is reported as enabled=false so the UI can prompt for setup.
 */
export const GET = withAuth({ permission: "integration:read" }, async () => {
  const [states, instances] = await Promise.all([listModuleStates(), listInstances()]);
  const stateById = new Map(states.map((s) => [s.id, s]));

  const modules = moduleManifests().map((manifest) => {
    const state = stateById.get(manifest.id);
    const moduleInstances = instances.filter((i) => i.module_id === manifest.id);
    return {
      ...manifest,
      enabled: state?.enabled ?? false,
      installedAt: state?.installedAt.toISOString() ?? null,
      instanceCount: moduleInstances.length,
      healthyInstances: moduleInstances.filter((i) => i.health_status === "healthy").length,
      failingInstances: moduleInstances.filter(
        (i) => i.health_status === "unreachable" || i.health_status === "misconfigured",
      ).length,
    };
  });

  return NextResponse.json({ modules });
});
