"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, Plus, Send, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatRelativeTime } from "@/lib/utils/format";
import type { FieldDescriptor } from "@/lib/modules/types";

/**
 * Settings client.
 *
 * Three concerns that all live behind the settings permission: metric
 * retention and collection, notification channels, and user accounts. The
 * audit log is read-only and rendered from the server.
 */

export interface SettingsPayload {
  settings: {
    retentionDays: number;
    defaultPollIntervalSeconds: number;
    defaultTimeRange: string;
    alertEvaluationEnabled: boolean;
  };
  storage: { metricsBytes: number; metricRows: number };
  poller: {
    running: boolean;
    cycle: number;
    lastTickAt: string | null;
    lastDurationMs: number | null;
    lastError: string | null;
    intervalSeconds: number;
  };
}

export interface ChannelItem {
  id: string;
  name: string;
  type: string;
  enabled: boolean;
  config: Record<string, unknown>;
  minSeverity: string;
  credentialsSet: Record<string, boolean>;
  lastDeliveryAt: string | null;
  lastDeliveryError: string | null;
}

export interface ProviderItem {
  type: string;
  name: string;
  description: string;
  icon: string;
  configFields: FieldDescriptor[];
  credentialFields: FieldDescriptor[];
}

export interface UserItem {
  id: string;
  email: string;
  name: string;
  role: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuditItem {
  id: string;
  action: string;
  actorEmail: string | null;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
}

export function SettingsClient({
  initial,
  channels,
  providers,
  users,
  audit,
  canManageUsers,
}: {
  initial: SettingsPayload;
  channels: ChannelItem[];
  providers: ProviderItem[];
  users: UserItem[];
  audit: AuditItem[];
  canManageUsers: boolean;
}) {
  const [tab, setTab] = React.useState<"collection" | "notifications" | "users" | "audit">(
    "collection",
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-1 rounded-md border border-border bg-surface p-0.5">
        {(
          [
            ["collection", "Collection"],
            ["notifications", "Notifications"],
            ...(canManageUsers ? ([["users", "Users"]] as const) : []),
            ["audit", "Audit log"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value as typeof tab)}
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

      {tab === "collection" && <CollectionSettings initial={initial} />}
      {tab === "notifications" && (
        <NotificationsSettings channels={channels} providers={providers} />
      )}
      {tab === "users" && canManageUsers && <UsersSettings users={users} />}
      {tab === "audit" && <AuditSettings audit={audit} />}
    </div>
  );
}

function CollectionSettings({ initial }: { initial: SettingsPayload }) {
  const { toast } = useToast();
  const router = useRouter();
  const [retentionDays, setRetentionDays] = React.useState(String(initial.settings.retentionDays));
  const [pollInterval, setPollInterval] = React.useState(
    String(initial.settings.defaultPollIntervalSeconds),
  );
  const [defaultRange, setDefaultRange] = React.useState(initial.settings.defaultTimeRange);
  const [alertsEnabled, setAlertsEnabled] = React.useState(
    initial.settings.alertEvaluationEnabled,
  );
  const [saving, setSaving] = React.useState(false);
  const [polling, setPolling] = React.useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          retentionDays: Number.parseInt(retentionDays, 10),
          defaultPollIntervalSeconds: Number.parseInt(pollInterval, 10),
          defaultTimeRange: defaultRange,
          alertEvaluationEnabled: alertsEnabled,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not save settings.");
      }
      toast({ title: "Settings saved", tone: "success" });
      router.refresh();
    } catch (err) {
      toast({
        title: "Save failed",
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const pollNow = async () => {
    setPolling(true);
    try {
      await fetch("/api/settings", { method: "POST" });
      toast({ title: "Collection cycle triggered", tone: "info" });
      router.refresh();
    } finally {
      setPolling(false);
    }
  };

  const bytes = initial.storage.metricsBytes;

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card className="p-4">
        <h2 className="text-[13px] font-semibold text-text">Metric collection</h2>
        <p className="mt-0.5 text-[11px] text-subtle">
          How often metrics are collected and how long they are kept.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field
            label="Retention"
            htmlFor="retention"
            help="Days of history to keep. Older samples are pruned automatically."
          >
            <Input
              id="retention"
              type="number"
              min={1}
              max={3650}
              value={retentionDays}
              onChange={(e) => setRetentionDays(e.target.value)}
            />
          </Field>

          <Field
            label="Default poll interval"
            htmlFor="poll"
            help="Seconds between collection cycles for connections without an override."
          >
            <Input
              id="poll"
              type="number"
              min={5}
              max={86400}
              value={pollInterval}
              onChange={(e) => setPollInterval(e.target.value)}
            />
          </Field>

          <Field label="Default chart range" htmlFor="range">
            <Select
              id="range"
              value={defaultRange}
              onChange={(e) => setDefaultRange(e.target.value)}
            >
              <option value="15m">15 minutes</option>
              <option value="1h">1 hour</option>
              <option value="6h">6 hours</option>
              <option value="24h">24 hours</option>
              <option value="7d">7 days</option>
              <option value="30d">30 days</option>
            </Select>
          </Field>

          <Field label="Alert evaluation" htmlFor="alerts">
            <label className="flex h-9 cursor-pointer items-center gap-2 text-[13px] text-muted">
              <input
                id="alerts"
                type="checkbox"
                checked={alertsEnabled}
                onChange={(e) => setAlertsEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border bg-surface-raised accent-[hsl(var(--accent))]"
              />
              Evaluate alert rules each cycle
            </label>
          </Field>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={save} disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </Button>
          <Button variant="secondary" size="sm" onClick={pollNow} disabled={polling}>
            {polling ? "Collecting…" : "Collect now"}
          </Button>
        </div>
      </Card>

      <Card className="p-4">
        <h2 className="text-[13px] font-semibold text-text">Storage and collection status</h2>
        <dl className="mt-4 space-y-2.5 text-[12px]">
          <Row label="Stored metric samples" value={initial.storage.metricRows.toLocaleString()} />
          <Row label="Time-series size" value={formatBytesLocal(bytes)} />
          <Row label="Collection cycles" value={String(initial.poller.cycle)} />
          <Row
            label="Last cycle"
            value={initial.poller.lastTickAt ? formatRelativeTime(initial.poller.lastTickAt) : "never"}
          />
          <Row
            label="Last duration"
            value={initial.poller.lastDurationMs !== null ? `${initial.poller.lastDurationMs} ms` : "—"}
          />
          <Row label="Interval" value={`${initial.poller.intervalSeconds}s`} />
        </dl>
        {initial.poller.lastError && (
          <p className="mt-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[11px] text-danger">
            {initial.poller.lastError}
          </p>
        )}
        <p className="mt-4 border-t border-border-subtle pt-3 text-[10px] leading-relaxed text-subtle">
          The embedded collector runs inside this application process. For a multi-instance
          deployment, disable it and run the collector as a separate worker so only one
          process writes samples.
        </p>
      </Card>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-subtle">{label}</dt>
      <dd className="font-medium tabular text-text">{value}</dd>
    </div>
  );
}

function formatBytesLocal(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function NotificationsSettings({
  channels,
  providers,
}: {
  channels: ChannelItem[];
  providers: ProviderItem[];
}) {
  const { toast } = useToast();
  const [creating, setCreating] = React.useState(false);
  const [type, setType] = React.useState(providers[0]?.type ?? "discord");
  const [name, setName] = React.useState("");
  const [config, setConfig] = React.useState<Record<string, unknown>>({});
  const [credentials, setCredentials] = React.useState<Record<string, unknown>>({});
  const [minSeverity, setMinSeverity] = React.useState("warning");
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const provider = providers.find((p) => p.type === type);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusyId("new");
    try {
      const res = await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, type, config, credentials, minSeverity }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not create the channel.");
      }
      toast({ title: "Notification channel created", tone: "success" });
      window.location.reload();
    } catch (err) {
      toast({
        title: "Create failed",
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const test = async (channel: ChannelItem) => {
    setBusyId(channel.id);
    try {
      const res = await fetch(`/api/notifications/${channel.id}/test`, { method: "POST" });
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      toast({
        title: body?.ok ? "Test notification delivered" : "Test delivery failed",
        description: body?.error,
        tone: body?.ok ? "success" : "error",
      });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (channel: ChannelItem) => {
    setBusyId(channel.id);
    try {
      await fetch(`/api/notifications/${channel.id}`, { method: "DELETE" });
      toast({ title: "Channel removed", tone: "info" });
      window.location.reload();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[13px] font-semibold text-text">Notification channels</h2>
            <p className="mt-0.5 text-[11px] text-subtle">
              Where alerts are delivered when they fire.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setCreating((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            Add channel
          </Button>
        </div>

        {channels.length === 0 ? (
          <p className="mt-4 rounded-md border border-dashed border-border px-4 py-8 text-center text-[11px] text-subtle">
            No channels configured. Alerts are recorded in the database either way; add a
            channel to also receive them externally.
          </p>
        ) : (
          <ul className="mt-4 divide-y divide-border-subtle">
            {channels.map((channel) => (
              <li key={channel.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-[12px] font-medium text-text">{channel.name}</p>
                    <Badge tone="neutral">{channel.type}</Badge>
                    <Badge tone={channel.enabled ? "ok" : "neutral"}>
                      {channel.enabled ? "enabled" : "disabled"}
                    </Badge>
                    <span className="text-[10px] text-subtle">
                      ≥ {channel.minSeverity}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10px] text-subtle">
                    {channel.lastDeliveryAt
                      ? `Last delivery ${formatRelativeTime(channel.lastDeliveryAt)}`
                      : "No deliveries yet"}
                    {channel.lastDeliveryError && ` · last error: ${channel.lastDeliveryError}`}
                  </p>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === channel.id}
                    onClick={() => test(channel)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    Test
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    disabled={busyId === channel.id}
                    onClick={() => remove(channel)}
                    aria-label={`Remove ${channel.name}`}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-danger" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {creating && provider && (
        <Card className="p-4">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[13px] font-semibold text-text">New channel</h2>
            <Button variant="ghost" size="icon-sm" onClick={() => setCreating(false)} aria-label="Close">
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>

          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
            <Field label="Provider" htmlFor="ch-type">
              <Select
                id="ch-type"
                value={type}
                onChange={(e) => {
                  setType(e.target.value);
                  setConfig({});
                  setCredentials({});
                }}
              >
                {providers.map((p) => (
                  <option key={p.type} value={p.type}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>

            <Field label="Channel name" htmlFor="ch-name" required>
              <Input
                id="ch-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={`${provider.name} alerts`}
                required
              />
            </Field>

            <p className="text-[11px] leading-relaxed text-subtle sm:col-span-2">
              {provider.description}
            </p>

            {provider.configFields.map((field) => (
              <Field key={field.name} label={field.label} htmlFor={`ch-cfg-${field.name}`} required={field.required}>
                <Input
                  id={`ch-cfg-${field.name}`}
                  type={field.type === "number" ? "number" : "text"}
                  value={
                    config[field.name] === undefined ? "" : String(config[field.name])
                  }
                  onChange={(e) =>
                    setConfig((prev) => ({
                      ...prev,
                      [field.name]:
                        field.type === "number" ? Number.parseInt(e.target.value, 10) : e.target.value,
                    }))
                  }
                  placeholder={field.placeholder}
                />
              </Field>
            ))}

            {provider.credentialFields.map((field) => (
              <Field key={field.name} label={field.label} htmlFor={`ch-cred-${field.name}`} required={field.required}>
                <Input
                  id={`ch-cred-${field.name}`}
                  type={field.type === "password" ? "password" : "text"}
                  value={
                    credentials[field.name] === undefined ? "" : String(credentials[field.name])
                  }
                  onChange={(e) =>
                    setCredentials((prev) => ({ ...prev, [field.name]: e.target.value }))
                  }
                  placeholder={field.placeholder}
                  autoComplete="off"
                />
              </Field>
            ))}

            <Field label="Minimum severity" htmlFor="ch-sev">
              <Select
                id="ch-sev"
                value={minSeverity}
                onChange={(e) => setMinSeverity(e.target.value)}
              >
                <option value="info">Info and above</option>
                <option value="warning">Warning and above</option>
                <option value="error">Error and above</option>
                <option value="critical">Critical only</option>
              </Select>
            </Field>

            <div className="flex items-end gap-2">
              <Button type="submit" variant="primary" size="sm" disabled={busyId === "new"}>
                Create channel
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

function UsersSettings({ users }: { users: UserItem[] }) {
  const { toast } = useToast();
  const [open, setOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [name, setName] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [role, setRole] = React.useState("viewer");
  const [busy, setBusy] = React.useState(false);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name, password, role }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Could not create the user.");
      }
      toast({ title: "User created", tone: "success" });
      window.location.reload();
    } catch (err) {
      toast({
        title: "Create failed",
        description: err instanceof Error ? err.message : undefined,
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-[13px] font-semibold text-text">Users</h2>
            <p className="mt-0.5 text-[11px] text-subtle">
              Admins manage users and integrations; operators configure integrations; viewers
              are read-only.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setOpen((v) => !v)}>
            <Plus className="h-3.5 w-3.5" />
            Add user
          </Button>
        </div>

        <table className="mt-4 w-full border-collapse text-[12px]">
          <thead>
            <tr className="border-b border-border">
              {["Name", "Email", "Role", "Last sign-in"].map((label) => (
                <th
                  key={label}
                  className="px-2 py-2 text-left text-[10px] font-medium uppercase tracking-wider text-subtle"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {users.map((user) => (
              <tr key={user.id}>
                <td className="px-2 py-2.5 font-medium text-text">{user.name}</td>
                <td className="px-2 py-2.5 text-muted">{user.email}</td>
                <td className="px-2 py-2.5">
                  <Badge tone={user.role === "admin" ? "accent" : "neutral"}>{user.role}</Badge>
                </td>
                <td className="px-2 py-2.5 text-muted">
                  {user.lastLoginAt ? formatRelativeTime(user.lastLoginAt) : "never"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {open && (
        <Card className="p-4">
          <h2 className="mb-4 text-[13px] font-semibold text-text">New user</h2>
          <form onSubmit={create} className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="u-name" required>
              <Input id="u-name" value={name} onChange={(e) => setName(e.target.value)} required />
            </Field>
            <Field label="Email" htmlFor="u-email" required>
              <Input
                id="u-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            <Field label="Password" htmlFor="u-pass" required help="At least 10 characters.">
              <Input
                id="u-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                minLength={10}
                required
                autoComplete="new-password"
              />
            </Field>
            <Field label="Role" htmlFor="u-role">
              <Select id="u-role" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="viewer">Viewer</option>
                <option value="operator">Operator</option>
                <option value="admin">Administrator</option>
              </Select>
            </Field>
            <div className="flex items-center gap-2 sm:col-span-2">
              <Button type="submit" variant="primary" size="sm" disabled={busy}>
                Create user
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}

function AuditSettings({ audit }: { audit: AuditItem[] }) {
  const [copied, setCopied] = React.useState<string | null>(null);

  return (
    <Card className="overflow-hidden">
      <div className="border-b border-border px-4 py-3">
        <h2 className="text-[13px] font-semibold text-text">Audit log</h2>
        <p className="mt-0.5 text-[11px] text-subtle">
          Every privileged action, newest first. Secret values are redacted before writing.
        </p>
      </div>

      {audit.length === 0 ? (
        <p className="px-4 py-12 text-center text-[11px] text-subtle">No audit entries yet.</p>
      ) : (
        <ul className="divide-y divide-border-subtle">
          {audit.map((entry) => (
            <li key={entry.id} className="flex items-start gap-3 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <code className="rounded bg-surface-hover px-1.5 py-px text-[11px] text-text">
                    {entry.action}
                  </code>
                  {entry.targetType && (
                    <span className="text-[10px] text-subtle">
                      {entry.targetType}
                      {entry.targetId ? ` · ${entry.targetId.slice(0, 8)}` : ""}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[10px] text-subtle">
                  {entry.actorEmail ?? "system"}
                  {entry.ipAddress ? ` · ${entry.ipAddress}` : ""} ·{" "}
                  {formatRelativeTime(entry.createdAt)}
                </p>
                {Object.keys(entry.metadata ?? {}).length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(JSON.stringify(entry.metadata, null, 2))
                        .then(() => {
                          setCopied(entry.id);
                          window.setTimeout(() => setCopied(null), 1500);
                        });
                    }}
                    className="mt-1 flex items-center gap-1 text-[10px] text-subtle transition-colors hover:text-text"
                  >
                    {copied === entry.id ? (
                      <Check className="h-3 w-3" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copied === entry.id ? "copied" : "copy metadata"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
