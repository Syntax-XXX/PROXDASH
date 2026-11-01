"use client";

import * as React from "react";
import { BellOff, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge, StatusDot, type Tone } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/progress";
import { useApi, useLiveRefresh } from "@/lib/hooks/use-api";
import { useToast } from "@/components/ui/toast";
import { formatRelativeTime } from "@/lib/utils/format";

/**
 * Alerts page.
 *
 * Two halves: firing alerts (what is wrong now) and rules (what to watch for).
 * Rules are generic — they reference normalized metric names and resource
 * kinds, so the same rule works across every integration that reports them.
 */

interface AlertItem {
  id: string;
  ruleId: string | null;
  ruleName: string | null;
  integrationName: string | null;
  status: string;
  severity: string;
  title: string;
  message: string | null;
  targetKind: string;
  scopeId: string | null;
  value: number | null;
  threshold: number | null;
  startedAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

interface RuleItem {
  id: string;
  name: string;
  enabled: boolean;
  integrationInstanceId: string | null;
  kind: string;
  targetKind: string;
  metric: string | null;
  comparator: string;
  threshold: number | null;
  forSeconds: number;
  severity: string;
}

interface CatalogEntry {
  name: string;
  label: string;
  unit: string;
  kinds: string[];
  category?: string;
  description?: string;
  suggestedThresholds: { warning: number; critical: number } | null;
}

const SEVERITY_TONE: Record<string, Tone> = {
  info: "info",
  warning: "warn",
  error: "critical",
  critical: "critical",
};

const COMPARATOR_LABEL: Record<string, string> = {
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
  eq: "=",
  neq: "≠",
};

export function AlertsClient({
  instances,
}: {
  instances: Array<{ id: string; name: string }>;
}) {
  const { toast } = useToast();
  const [tab, setTab] = React.useState<"firing" | "rules">("firing");
  const [showForm, setShowForm] = React.useState(false);

  const alerts = useApi<{ counts: Record<string, number>; alerts: AlertItem[] }>(
    "/api/alerts?status=firing",
    { live: true, fallbackIntervalMs: 45_000 },
  );
  const rules = useApi<{ rules: RuleItem[]; catalog: CatalogEntry[] }>("/api/alerts/rules");

  useLiveRefresh(() => {
    alerts.refresh();
    rules.refresh();
  }, { fallbackIntervalMs: 60_000 });

  const counts = alerts.data?.counts;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-0.5">
          {(
            [
              ["firing", `Firing${counts?.firing ? ` (${counts.firing})` : ""}`],
              ["rules", `Rules${rules.data?.rules.length ? ` (${rules.data.rules.length})` : ""}`],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTab(value)}
              className={cn(
                "rounded px-2.5 py-1 text-[12px] transition-colors",
                tab === value
                  ? "bg-accent-muted font-medium text-accent"
                  : "text-muted hover:bg-surface-hover hover:text-text",
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {counts && counts.firing > 0 && (
          <div className="flex items-center gap-2 text-[11px]">
            {counts.critical > 0 && <Badge tone="critical">{counts.critical} critical</Badge>}
            {counts.warning > 0 && <Badge tone="warn">{counts.warning} warning</Badge>}
          </div>
        )}

        <div className="ml-auto flex items-center gap-2">
          {tab === "rules" && (
            <Button variant="primary" size="sm" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5" />
              New rule
            </Button>
          )}
        </div>
      </div>

      {tab === "firing" ? (
        <FiringAlerts
          alerts={alerts.data?.alerts ?? []}
          loading={alerts.loading}
          error={alerts.error}
          onRetry={alerts.refresh}
        />
      ) : (
        <>
          {showForm && rules.data && (
            <RuleForm
              catalog={rules.data.catalog}
              instances={instances}
              onCreated={() => {
                setShowForm(false);
                rules.refresh();
                toast({ title: "Alert rule created", tone: "success" });
              }}
              onCancel={() => setShowForm(false)}
            />
          )}
          <RulesTable
            rules={rules.data?.rules ?? []}
            loading={rules.loading}
            error={rules.error}
            onRetry={rules.refresh}
            onChanged={() => {
              rules.refresh();
              alerts.refresh();
            }}
            onToast={(title, tone) => toast({ title, tone })}
          />
        </>
      )}
    </div>
  );
}

function FiringAlerts({
  alerts,
  loading,
  error,
  onRetry,
}: {
  alerts: AlertItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <Card className="px-4 py-10 text-center">
        <p className="text-[13px] font-medium text-danger">Could not load alerts</p>
        <p className="mt-1 text-[11px] text-subtle">{error}</p>
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-3">
          Retry
        </Button>
      </Card>
    );
  }

  if (loading) {
    return (
      <Card className="space-y-2 p-4">
        {Array.from({ length: 3 }).map((_, i) => (
          <Skeleton key={i} className="h-14 w-full" />
        ))}
      </Card>
    );
  }

  if (alerts.length === 0) {
    return (
      <Card className="flex flex-col items-center gap-2 py-16 text-center">
        <BellOff className="h-6 w-6 text-subtle" />
        <p className="text-[13px] font-medium text-text">No alerts are firing</p>
        <p className="max-w-md text-[11px] leading-relaxed text-subtle">
          Create a rule on the Rules tab to be warned about CPU, memory, or storage
          thresholds, or when a service goes offline.
        </p>
      </Card>
    );
  }

  return (
    <Card className="divide-y divide-border-subtle">
      {alerts.map((alert) => (
        <div key={alert.id} className="flex items-start gap-3 px-4 py-3">
          <span className="mt-1.5">
            <StatusDot tone={SEVERITY_TONE[alert.severity] ?? "warn"} pulse />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[12px] font-medium text-text">{alert.title}</p>
              <Badge tone={SEVERITY_TONE[alert.severity] ?? "warn"}>{alert.severity}</Badge>
              {alert.ruleName && (
                <span className="text-[10px] text-subtle">rule: {alert.ruleName}</span>
              )}
            </div>
            {alert.message && (
              <p className="mt-1 text-[11px] leading-relaxed text-muted">{alert.message}</p>
            )}
            <p className="mt-1 text-[10px] text-subtle">
              {alert.integrationName ? `${alert.integrationName} · ` : ""}
              {alert.targetKind}
              {alert.scopeId ? ` ${alert.scopeId}` : ""} · first seen{" "}
              {formatRelativeTime(alert.startedAt)} · last seen{" "}
              {formatRelativeTime(alert.lastSeenAt)}
            </p>
          </div>
          {alert.value !== null && alert.threshold !== null && (
            <div className="shrink-0 text-right text-[11px] tabular">
              <p className="text-text">{alert.value.toFixed(2)}</p>
              <p className="text-subtle">limit {alert.threshold}</p>
            </div>
          )}
        </div>
      ))}
    </Card>
  );
}

function RulesTable({
  rules,
  loading,
  error,
  onRetry,
  onChanged,
  onToast,
}: {
  rules: RuleItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onChanged: () => void;
  onToast: (title: string, tone: "success" | "error" | "info") => void;
}) {
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const toggle = async (rule: RuleItem) => {
    setBusyId(rule.id);
    try {
      const res = await fetch(`/api/alerts/rules/${rule.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !rule.enabled }),
      });
      if (!res.ok) throw new Error("Could not update the rule.");
      onToast(`Rule ${rule.enabled ? "disabled" : "enabled"}`, "success");
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (rule: RuleItem) => {
    setBusyId(rule.id);
    try {
      const res = await fetch(`/api/alerts/rules/${rule.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Could not delete the rule.");
      onToast("Rule deleted", "info");
      onChanged();
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Delete failed", "error");
    } finally {
      setBusyId(null);
    }
  };

  if (error) {
    return (
      <Card className="px-4 py-10 text-center">
        <p className="text-[13px] font-medium text-danger">Could not load rules</p>
        <p className="mt-1 text-[11px] text-subtle">{error}</p>
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-3">
          Retry
        </Button>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden">
      {loading ? (
        <div className="space-y-2 p-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : rules.length === 0 ? (
        <div className="px-4 py-16 text-center">
          <p className="text-[13px] font-medium text-muted">No alert rules yet</p>
          <p className="mx-auto mt-1 max-w-md text-[11px] leading-relaxed text-subtle">
            Rules compare a normalized metric against a threshold, or watch whether a
            service stays reachable. They are evaluated after every collection cycle.
          </p>
        </div>
      ) : (
        <table className="w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-border">
              {["Rule", "Target", "Condition", "Duration", "Severity", ""].map((label) => (
                <th
                  key={label}
                  className="px-3 py-2 text-left text-[10px] font-medium uppercase tracking-wider text-subtle"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {rules.map((rule) => (
              <tr key={rule.id} className="transition-colors hover:bg-surface-hover">
                <td className="px-3 py-2.5">
                  <div className="flex items-center gap-2">
                    <StatusDot tone={rule.enabled ? "ok" : "neutral"} />
                    <span className="font-medium text-text">{rule.name}</span>
                  </div>
                </td>
                <td className="px-3 py-2.5 text-muted">
                  <span className="capitalize">{rule.targetKind}</span>
                  <span className="ml-1.5 text-[10px] text-subtle">
                    {rule.integrationInstanceId ? "this connection" : "any integration"}
                  </span>
                </td>
                <td className="px-3 py-2.5 tabular text-muted">
                  {rule.kind === "status" ? (
                    <span>not reachable</span>
                  ) : (
                    <span>
                      {rule.metric} {COMPARATOR_LABEL[rule.comparator] ?? rule.comparator}{" "}
                      {rule.threshold}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2.5 text-muted">
                  {rule.forSeconds > 0 ? `${rule.forSeconds}s` : "immediate"}
                </td>
                <td className="px-3 py-2.5">
                  <Badge tone={SEVERITY_TONE[rule.severity] ?? "warn"}>{rule.severity}</Badge>
                </td>
                <td className="px-3 py-2.5">
                  <div className="flex items-center justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busyId === rule.id}
                      onClick={() => toggle(rule)}
                    >
                      {rule.enabled ? "Disable" : "Enable"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={busyId === rule.id}
                      onClick={() => remove(rule)}
                      aria-label={`Delete ${rule.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-danger" />
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function RuleForm({
  catalog,
  instances,
  onCreated,
  onCancel,
}: {
  catalog: CatalogEntry[];
  instances: Array<{ id: string; name: string }>;
  onCreated: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = React.useState("");
  const [kind, setKind] = React.useState<"metric" | "status">("metric");
  const [targetKind, setTargetKind] = React.useState("node");
  const [metric, setMetric] = React.useState("cpu");
  const [comparator, setComparator] = React.useState("gt");
  const [threshold, setThreshold] = React.useState("80");
  const [forSeconds, setForSeconds] = React.useState("0");
  const [severity, setSeverity] = React.useState("warning");
  const [instanceId, setInstanceId] = React.useState("all");
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);

  // Only offer metrics that apply to the selected resource kind.
  const applicable = catalog.filter(
    (entry) => entry.kinds.length === 0 || entry.kinds.includes(targetKind),
  );
  const selected = catalog.find((entry) => entry.name === metric);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/alerts/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          kind,
          targetKind,
          metric: kind === "metric" ? metric : null,
          comparator,
          threshold: kind === "metric" ? Number.parseFloat(threshold) : null,
          forSeconds: Number.parseInt(forSeconds, 10) || 0,
          severity,
          integrationInstanceId: instanceId === "all" ? null : instanceId,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not create the rule.");
      }
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the rule.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card className="p-4">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-[13px] font-semibold text-text">New alert rule</h2>
        <Button variant="ghost" size="icon-sm" onClick={onCancel} aria-label="Close">
          <X className="h-3.5 w-3.5" />
        </Button>
      </div>

      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="Rule name" htmlFor="rule-name" required className="sm:col-span-2 lg:col-span-3">
          <Input
            id="rule-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Node CPU above 90%"
            required
          />
        </Field>

        <Field label="Rule type" htmlFor="rule-kind">
          <Select
            id="rule-kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as "metric" | "status")}
          >
            <option value="metric">Metric threshold</option>
            <option value="status">Service offline</option>
          </Select>
        </Field>

        <Field label="Applies to" htmlFor="rule-target">
          <Select
            id="rule-target"
            value={targetKind}
            onChange={(e) => {
              setTargetKind(e.target.value);
              const next = catalog.find(
                (entry) => entry.kinds.length === 0 || entry.kinds.includes(e.target.value),
              );
              if (next) setMetric(next.name);
            }}
          >
            <option value="node">Nodes</option>
            <option value="vm">Virtual machines</option>
            <option value="container">Containers</option>
            <option value="storage">Storage</option>
            <option value="integration">Integrations</option>
          </Select>
        </Field>

        <Field label="Connection" htmlFor="rule-instance">
          <Select
            id="rule-instance"
            value={instanceId}
            onChange={(e) => setInstanceId(e.target.value)}
          >
            <option value="all">Any integration</option>
            {instances.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </Select>
        </Field>

        {kind === "metric" && (
          <>
            <Field label="Metric" htmlFor="rule-metric">
              <Select
                id="rule-metric"
                value={metric}
                onChange={(e) => setMetric(e.target.value)}
              >
                {applicable.map((entry) => (
                  <option key={entry.name} value={entry.name}>
                    {entry.label}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Condition" htmlFor="rule-comparator">
              <Select
                id="rule-comparator"
                value={comparator}
                onChange={(e) => setComparator(e.target.value)}
              >
                <option value="gt">is above</option>
                <option value="gte">is at or above</option>
                <option value="lt">is below</option>
                <option value="lte">is at or below</option>
              </Select>
            </Field>

            <Field
              label="Threshold"
              htmlFor="rule-threshold"
              help={
                selected?.suggestedThresholds
                  ? `Suggested: ${selected.suggestedThresholds.warning} warning, ${selected.suggestedThresholds.critical} critical`
                  : undefined
              }
            >
              <Input
                id="rule-threshold"
                type="number"
                step="any"
                value={threshold}
                onChange={(e) => setThreshold(e.target.value)}
              />
            </Field>
          </>
        )}

        <Field
          label="Must hold for"
          htmlFor="rule-duration"
          help="Seconds before firing. Dampens brief spikes."
        >
          <Input
            id="rule-duration"
            type="number"
            min={0}
            max={86400}
            value={forSeconds}
            onChange={(e) => setForSeconds(e.target.value)}
          />
        </Field>

        <Field label="Severity" htmlFor="rule-severity">
          <Select
            id="rule-severity"
            value={severity}
            onChange={(e) => setSeverity(e.target.value)}
          >
            <option value="info">Info</option>
            <option value="warning">Warning</option>
            <option value="error">Error</option>
            <option value="critical">Critical</option>
          </Select>
        </Field>

        {error && (
          <p className="text-[11px] text-danger sm:col-span-2 lg:col-span-3">{error}</p>
        )}

        <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
          <Button type="submit" variant="primary" size="sm" disabled={submitting}>
            {submitting ? "Creating…" : "Create rule"}
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </form>
    </Card>
  );
}
