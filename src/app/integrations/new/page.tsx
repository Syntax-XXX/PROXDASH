import type { Metadata } from "next";
import { PageShell, requirePageUser } from "@/components/layout/page-shell";
import { AddIntegrationClient, type ModuleOption } from "./add-integration-client";
import { listModules } from "@/lib/modules/registry";
import { listModuleStates } from "@/lib/modules/integrations";

export const metadata: Metadata = { title: "Add integration" };
export const dynamic = "force-dynamic";

/** Add-integration wizard; the available modules come from the registry. */
export default async function AddIntegrationPage() {
  await requirePageUser();
  const moduleStates = await listModuleStates();
  const enabledById = new Map(moduleStates.map((m) => [m.id, m.enabled]));

  const modules: ModuleOption[] = listModules().map((mod) => ({
    id: mod.manifest.id,
    name: mod.manifest.name,
    description: mod.manifest.description,
    version: mod.manifest.version,
    category: mod.manifest.category,
    capabilities: mod.manifest.capabilities,
    configFields: mod.manifest.configFields,
    credentialFields: mod.manifest.credentialFields,
    enabled: enabledById.get(mod.manifest.id) ?? false,
  }));

  return (
    <PageShell
      title="Add integration"
      description="Connect a service. Each module defines its own configuration and credentials."
    >
      <AddIntegrationClient modules={modules} />
    </PageShell>
  );
}
