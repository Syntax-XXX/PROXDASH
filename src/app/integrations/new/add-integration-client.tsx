"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import { IntegrationForm, type IntegrationFormValues } from "@/components/integrations/integration-form";
import { cn } from "@/lib/utils/cn";
import type { FieldDescriptor } from "@/lib/modules/types";

/**
 * Add-integration flow.
 *
 * Step one picks a module; step two renders that module's own configuration
 * schema. The core never hard-codes a vendor form — it renders whatever fields
 * the chosen module declares.
 */

export interface ModuleOption {
  id: string;
  name: string;
  description: string;
  version: string;
  category: string;
  capabilities: string[];
  configFields: FieldDescriptor[];
  credentialFields: FieldDescriptor[];
  enabled: boolean;
}

export function AddIntegrationClient({ modules }: { modules: ModuleOption[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [selectedId, setSelectedId] = React.useState<string | null>(
    modules.length === 1 ? modules[0].id : null,
  );

  const selected = modules.find((m) => m.id === selectedId) ?? null;

  const submit = async (values: IntegrationFormValues) => {
    if (!selected) return;
    const res = await fetch("/api/integrations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        moduleId: selected.id,
        name: values.name,
        config: values.config,
        credentials: values.credentials,
        enabled: values.enabled,
        pollIntervalSeconds: values.pollIntervalSeconds,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        fieldErrors?: Record<string, string>;
      } | null;
      if (body?.fieldErrors) {
        throw new Error(Object.values(body.fieldErrors).join(" "));
      }
      throw new Error(body?.error ?? "Could not save the integration.");
    }
    const created = (await res.json()) as { instance: { id: string } };
    toast({ title: "Integration added", tone: "success" });
    router.push(`/integrations/${created.instance.id}`);
    router.refresh();
  };

  const test = async (values: IntegrationFormValues) => {
    if (!selected) return { ok: false, message: "No module selected." };
    const res = await fetch("/api/integrations/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        moduleId: selected.id,
        config: values.config,
        credentials: values.credentials,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: string;
      message?: string;
      fieldErrors?: Record<string, string>;
    } | null;
    return {
      ok: body?.ok ?? false,
      status: body?.status,
      message: body?.message,
      fieldErrors: body?.fieldErrors,
    };
  };

  return (
    <div className="space-y-5">
      <section>
        <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-subtle">
          Step 1 · Choose a module
        </h2>
        <div className="grid gap-3 md:grid-cols-2">
          {modules.map((module) => (
            <button
              key={module.id}
              type="button"
              onClick={() => setSelectedId(module.id)}
              className={cn(
                "text-left transition-transform duration-150 active:scale-[0.995]",
              )}
            >
              <Card
                className={cn(
                  "h-full p-4 transition-colors",
                  module.id === selectedId
                    ? "border-accent/60 ring-1 ring-accent/30"
                    : "hover:border-border-strong",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[13px] font-semibold text-text">{module.name}</p>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {!module.enabled && <Badge tone="warn">module disabled</Badge>}
                    <Badge tone={module.id === selectedId ? "accent" : "neutral"}>
                      v{module.version}
                    </Badge>
                  </div>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                  {module.description}
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1">
                  {module.capabilities.map((capability) => (
                    <span
                      key={capability}
                      className="rounded border border-border bg-surface-hover px-1.5 py-px text-[9px] uppercase tracking-wide text-subtle"
                    >
                      {capability}
                    </span>
                  ))}
                </div>
              </Card>
            </button>
          ))}
        </div>
      </section>

      {selected && (
        <section className="animate-slide-up">
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-subtle">
            Step 2 · Configure {selected.name}
          </h2>
          <IntegrationForm
            moduleName={selected.name}
            moduleDescription={selected.description}
            configFields={selected.configFields}
            credentialFields={selected.credentialFields}
            submitLabel="Add integration"
            onSubmit={submit}
            onTest={test}
          />
        </section>
      )}
    </div>
  );
}
