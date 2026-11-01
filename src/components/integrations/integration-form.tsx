"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Loader2, PlugZap } from "lucide-react";
import { cn } from "@/lib/utils/cn";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import type { FieldDescriptor } from "@/lib/modules/types";

/**
 * Schema-driven integration form.
 *
 * The form is built entirely from the module manifest's `configFields` and
 * `credentialFields`. The core has no knowledge of Proxmox — or of any other
 * vendor — so a new module's settings page needs no changes here.
 *
 * Secret fields are write-only: an existing value is never sent to the
 * browser. When a secret is already stored the input shows a placeholder and
 * an empty submission leaves it unchanged.
 */

export interface IntegrationFormValues {
  name: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
  enabled: boolean;
  pollIntervalSeconds: number | null;
}

export function IntegrationForm({
  moduleName,
  moduleDescription,
  configFields,
  credentialFields,
  initial,
  credentialsSet,
  submitLabel,
  onSubmit,
  onTest,
  onDelete,
}: {
  moduleName: string;
  moduleDescription?: string;
  configFields: FieldDescriptor[];
  credentialFields: FieldDescriptor[];
  initial?: Partial<IntegrationFormValues>;
  /** Which secret fields already have a stored value. */
  credentialsSet?: Record<string, boolean>;
  submitLabel: string;
  onSubmit: (values: IntegrationFormValues) => Promise<void>;
  onTest?: (values: IntegrationFormValues) => Promise<{
    ok: boolean;
    status?: string;
    message?: string;
    fieldErrors?: Record<string, string>;
  }>;
  onDelete?: () => Promise<void>;
}) {
  const [name, setName] = React.useState(initial?.name ?? moduleName);
  const [config, setConfig] = React.useState<Record<string, unknown>>(
    () => buildDefaults(configFields, initial?.config),
  );
  const [credentials, setCredentials] = React.useState<Record<string, unknown>>(() => ({
    ...(initial?.credentials ?? {}),
  }));
  const [enabled, setEnabled] = React.useState(initial?.enabled ?? true);
  const [pollInterval, setPollInterval] = React.useState<string>(
    initial?.pollIntervalSeconds ? String(initial.pollIntervalSeconds) : "",
  );

  const [submitting, setSubmitting] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [testResult, setTestResult] = React.useState<{
    ok: boolean;
    message?: string;
    status?: string;
  } | null>(null);

  const values = (): IntegrationFormValues => ({
    name: name.trim(),
    config,
    // Only send secret fields the user actually typed into.
    credentials: Object.fromEntries(
      Object.entries(credentials).filter(([, value]) => value !== "" && value !== undefined),
    ),
    enabled,
    pollIntervalSeconds: pollInterval ? Number.parseInt(pollInterval, 10) : null,
  });

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    setFieldErrors({});
    try {
      await onSubmit(values());
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not save the integration.";
      setError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleTest = async () => {
    if (!onTest) return;
    setTesting(true);
    setTestResult(null);
    setFieldErrors({});
    try {
      const result = await onTest(values());
      setTestResult({
        ok: result.ok,
        message: result.message,
        status: result.status,
      });
      if (result.fieldErrors) setFieldErrors(result.fieldErrors);
    } catch (err) {
      setTestResult({
        ok: false,
        message: err instanceof Error ? err.message : "The test could not be completed.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <section className="rounded-lg border border-border bg-surface p-4">
        <header className="mb-4">
          <h2 className="text-[13px] font-semibold text-text">Connection</h2>
          <p className="mt-0.5 text-[11px] text-subtle">
            {moduleDescription ?? `Configure a ${moduleName} connection.`}
          </p>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Display name" htmlFor="name" required className="sm:col-span-2">
            <Input
              id="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={moduleName}
              required
            />
          </Field>

          {configFields.map((field) => (
            <Field
              key={field.name}
              label={field.label}
              htmlFor={`config-${field.name}`}
              required={field.required}
              help={field.help}
              error={fieldErrors[field.name]}
              className={field.type === "text" && field.name === "host" ? "sm:col-span-2" : undefined}
            >
              <ConfigInput
                field={field}
                value={config[field.name]}
                onChange={(value) => setConfig((prev) => ({ ...prev, [field.name]: value }))}
              />
            </Field>
          ))}
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[13px] font-semibold text-text">Credentials</h2>
            <p className="mt-0.5 text-[11px] text-subtle">
              Encrypted at rest and never returned to the browser.
            </p>
          </div>
          <Badge tone="info">read-only access</Badge>
        </header>

        <div className="grid gap-4 sm:grid-cols-2">
          {credentialFields.map((field) => {
            const alreadySet = credentialsSet?.[field.name] === true;
            return (
              <Field
                key={field.name}
                label={field.label}
                htmlFor={`cred-${field.name}`}
                required={field.required && !alreadySet}
                help={field.help}
                error={fieldErrors[field.name]}
              >
                <Input
                  id={`cred-${field.name}`}
                  type={field.type === "password" ? "password" : "text"}
                  value={typeof credentials[field.name] === "string" ? (credentials[field.name] as string) : ""}
                  onChange={(e) =>
                    setCredentials((prev) => ({ ...prev, [field.name]: e.target.value }))
                  }
                  placeholder={
                    alreadySet
                      ? "•••••••• saved — leave blank to keep"
                      : (field.placeholder ?? "")
                  }
                  autoComplete="off"
                />
              </Field>
            );
          })}
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-4 text-[13px] font-semibold text-text">Collection</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Poll interval override"
            htmlFor="pollInterval"
            help="Seconds. Leave blank to use the global default."
          >
            <Input
              id="pollInterval"
              type="number"
              min={5}
              max={86400}
              value={pollInterval}
              onChange={(e) => setPollInterval(e.target.value)}
              placeholder="Global default"
            />
          </Field>

          <Field label="Status" htmlFor="enabled">
            <label className="flex h-9 cursor-pointer items-center gap-2 text-[13px] text-muted">
              <input
                id="enabled"
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-border bg-surface-raised accent-[hsl(var(--accent))]"
              />
              Collect metrics from this connection
            </label>
          </Field>
        </div>
      </section>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-[12px] text-danger"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {testResult && (
        <div
          role="status"
          className={cn(
            "flex items-start gap-2 rounded-md border px-3 py-2 text-[12px]",
            testResult.ok
              ? "border-success/30 bg-success/10 text-success"
              : "border-warning/30 bg-warning/10 text-warning",
          )}
        >
          {testResult.ok ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>
            {testResult.ok
              ? `Connection succeeded${testResult.message ? ` — ${testResult.message}` : ""}`
              : `${testResult.status ? `${testResult.status}: ` : ""}${testResult.message ?? "Connection failed."}`}
          </span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="primary" size="md" disabled={submitting}>
          {submitting ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <PlugZap className="h-3.5 w-3.5" />
          )}
          {submitLabel}
        </Button>

        {onTest && (
          <Button type="button" variant="secondary" size="md" onClick={handleTest} disabled={testing}>
            {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
            Test connection
          </Button>
        )}

        {onDelete && (
          <Button
            type="button"
            variant="danger"
            size="md"
            className="ml-auto"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await onDelete();
              } finally {
                setDeleting(false);
              }
            }}
          >
            Remove integration
          </Button>
        )}
      </div>
    </form>
  );
}

function buildDefaults(
  fields: FieldDescriptor[],
  initial?: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...(initial ?? {}) };
  for (const field of fields) {
    if (out[field.name] === undefined && field.default !== undefined) {
      out[field.name] = field.default;
    }
    if (out[field.name] === undefined) {
      out[field.name] = field.type === "boolean" ? false : field.type === "number" ? "" : "";
    }
  }
  return out;
}

function ConfigInput({
  field,
  value,
  onChange,
}: {
  field: FieldDescriptor;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  if (field.type === "select") {
    return (
      <Select
        id={`config-${field.name}`}
        value={typeof value === "string" ? value : ""}
        onChange={(e) => onChange(e.target.value)}
      >
        {(field.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    );
  }

  if (field.type === "boolean") {
    return (
      <label className="flex h-9 cursor-pointer items-center gap-2 text-[13px] text-muted">
        <input
          id={`config-${field.name}`}
          type="checkbox"
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
          className="h-3.5 w-3.5 rounded border-border bg-surface-raised accent-[hsl(var(--accent))]"
        />
        {field.help ?? "Enabled"}
      </label>
    );
  }

  if (field.type === "number") {
    return (
      <Input
        id={`config-${field.name}`}
        type="number"
        value={value === undefined || value === null ? "" : String(value)}
        onChange={(e) =>
          onChange(e.target.value === "" ? "" : Number.parseInt(e.target.value, 10))
        }
        placeholder={field.placeholder}
      />
    );
  }

  return (
    <Input
      id={`config-${field.name}`}
      type={field.type === "url" ? "url" : "text"}
      value={typeof value === "string" ? value : ""}
      onChange={(e) => onChange(e.target.value)}
      placeholder={field.placeholder}
    />
  );
}
