"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/components/ui/toast";
import {
  IntegrationForm,
  type IntegrationFormValues,
} from "@/components/integrations/integration-form";
import { formatRelativeTime, statusTone } from "@/lib/utils/format";
import type { FieldDescriptor } from "@/lib/modules/types";

/**
 * Integration detail: connection settings, health, and recent activity.
 *
 * Credentials are write-only. The page receives only booleans describing which
 * secrets are already stored, never their values.
 */

export interface IntegrationDetail {
  id: string;
  moduleId: string;
  moduleName: string;
  moduleDescription: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  credentialsSet: Record<string, boolean>;
  healthStatus: string;
  healthMessage: string | null;
  healthCheckedAt: string | null;
  lastPolledAt: string | null;
  lastPollError: string | null;
  pollIntervalSeconds: number | null;
  configFields: FieldDescriptor[];
  credentialFields: FieldDescriptor[];
  resources: Array<{
    id: string;
    kind: string;
    name: string;
    status: string;
    scopeId: string;
  }>;
  recentEvents: Array<{
    id: string;
    severity: string;
    title: string;
    message: string | null;
    occurredAt: string;
  }>;
}

export function IntegrationDetailClient({ detail }: { detail: IntegrationDetail }) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirmRemove, setConfirmRemove] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<{ ok: boolean; message?: string } | null>(
    null,
  );

  const save = async (values: IntegrationFormValues) => {
    const res = await fetch(`/api/integrations/${detail.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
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
      if (body?.fieldErrors) throw new Error(Object.values(body.fieldErrors).join(" "));
      throw new Error(body?.error ?? "Could not save the integration.");
    }
    toast({ title: "Integration updated", tone: "success" });
    router.refresh();
  };

  const testSaved = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`/api/integrations/${detail.id}/test`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as {
        ok?: boolean;
        message?: string;
        status?: string;
      } | null;
      setTestResult({
        ok: body?.ok ?? false,
        message: body?.message ?? body?.status,
      });
      router.refresh();
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "Test failed.",
      });
    } finally {
      setTesting(false);
    }
  };

  const remove = async () => {
    const res = await fetch(`/api/integrations/${detail.id}`, { method: "DELETE" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? "Could not remove the integration.");
    }
    toast({ title: "Integration removed", tone: "info" });
    router.push("/integrations");
    router.refresh();
  };

  const tone = statusTone(detail.healthStatus);

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div>
        <IntegrationForm
          moduleName={detail.moduleName}
          moduleDescription={detail.moduleDescription}
          configFields={detail.configFields}
          credentialFields={detail.credentialFields}
          credentialsSet={detail.credentialsSet}
          initial={{
            name: detail.name,
            config: detail.config,
            enabled: detail.enabled,
            pollIntervalSeconds: detail.pollIntervalSeconds,
          }}
          submitLabel="Save changes"
          onSubmit={save}
          onTest={async (values) => {
            const res = await fetch(`/api/integrations/${detail.id}/test`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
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
          }}
          onDelete={async () => {
            if (!confirmRemove) {
              setConfirmRemove(true);
              toast({
                title: "Click remove again to confirm",
                description:
                  "This deletes the connection and all of its stored metrics and history.",
                tone: "warning",
              });
              return;
            }
            await remove();
          }}
        />
      </div>

      <aside className="space-y-4">
        <Card className="p-4">
          <h2 className="text-[12px] font-semibold text-text">Health</h2>
          <div className="mt-3 space-y-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-subtle">Status</span>
              <Badge
                tone={
                  tone === "ok" ? "ok" : tone === "critical" ? "critical" : tone === "warn" ? "warn" : "neutral"
                }
              >
                {detail.healthStatus}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-subtle">Checked</span>
              <span className="text-muted">
                {detail.healthCheckedAt ? formatRelativeTime(detail.healthCheckedAt) : "never"}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-subtle">Last collected</span>
              <span className="text-muted">
                {detail.lastPolledAt ? formatRelativeTime(detail.lastPolledAt) : "never"}
              </span>
            </div>
            {detail.healthMessage && (
              <p className="border-t border-border-subtle pt-2 text-subtle">
                {detail.healthMessage}
              </p>
            )}
            {detail.lastPollError && (
              <p className="border-t border-border-subtle pt-2 text-danger">
                {detail.lastPollError}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={testSaved}
            disabled={testing}
            className="mt-3 w-full rounded-md border border-border bg-surface-raised px-3 py-1.5 text-[12px] text-muted transition-colors hover:border-border-strong hover:text-text disabled:opacity-50"
          >
            {testing ? "Testing…" : "Re-test saved connection"}
          </button>

          {testResult && (
            <p
              className={`mt-2 text-[11px] ${testResult.ok ? "text-success" : "text-warning"}`}
            >
              {testResult.ok ? "Connection healthy" : testResult.message ?? "Connection failed"}
            </p>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="text-[12px] font-semibold text-text">
            Discovered resources
            <span className="ml-1.5 font-normal text-subtle">{detail.resources.length}</span>
          </h2>
          {detail.resources.length === 0 ? (
            <p className="mt-2 text-[11px] text-subtle">
              Nothing collected yet. Resources appear after the first successful cycle.
            </p>
          ) : (
            <ul className="mt-3 space-y-1.5 text-[11px]">
              {detail.resources.slice(0, 10).map((resource) => (
                <li key={resource.id} className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate text-muted">{resource.name}</span>
                  <span className="shrink-0 text-[10px] uppercase text-subtle">
                    {resource.kind}
                  </span>
                </li>
              ))}
              {detail.resources.length > 10 && (
                <li className="pt-1 text-[10px] text-subtle">
                  +{detail.resources.length - 10} more
                </li>
              )}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <h2 className="text-[12px] font-semibold text-text">Recent events</h2>
          {detail.recentEvents.length === 0 ? (
            <p className="mt-2 text-[11px] text-subtle">No events recorded.</p>
          ) : (
            <ul className="mt-3 space-y-2 text-[11px]">
              {detail.recentEvents.slice(0, 6).map((event) => (
                <li key={event.id}>
                  <p className="truncate text-muted">{event.title}</p>
                  <p className="text-[10px] text-subtle">
                    {event.severity} · {formatRelativeTime(event.occurredAt)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </aside>
    </div>
  );
}
