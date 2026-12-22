import "server-only";
import { isDeepStrictEqual } from "node:util";
import { query } from "@/lib/db/pool";
import { DecryptionError, decryptJson, encryptJson } from "@/lib/crypto/secrets";
import { getModule, listModules } from "@/lib/modules/registry";
import { mergeCredentials } from "@/lib/modules/stored-secrets";
import type {
  HealthReport,
  IntegrationProvider,
  ProviderContext,
  ProviderLogger,
} from "@/lib/modules/types";

/**
 * Integration instance service.
 *
 * This is the only module that decrypts integration credentials. Credentials
 * are decrypted in memory for the duration of a provider call and are never
 * returned to callers that serialize to the client.
 */

export interface IntegrationInstanceRow {
  id: string;
  module_id: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  health_status: string;
  health_message: string | null;
  health_checked_at: Date | null;
  poll_interval_seconds: number | null;
  last_polled_at: Date | null;
  last_poll_error: string | null;
  created_at: Date;
  updated_at: Date;
}

/** Shape sent to the browser: credentials are represented as booleans only. */
export interface PublicIntegrationInstance {
  id: string;
  moduleId: string;
  moduleName: string;
  name: string;
  enabled: boolean;
  config: Record<string, unknown>;
  healthStatus: string;
  healthMessage: string | null;
  healthCheckedAt: string | null;
  pollIntervalSeconds: number | null;
  lastPolledAt: string | null;
  lastPollError: string | null;
  /** Which secret fields are already set, so the form can show "saved". */
  credentialsSet: Record<string, boolean>;
}

const logger: ProviderLogger = {
  debug: (m, meta) => console.debug(`[integration] ${m}`, meta ?? ""),
  info: (m, meta) => console.info(`[integration] ${m}`, meta ?? ""),
  warn: (m, meta) => console.warn(`[integration] ${m}`, meta ?? ""),
  error: (m, meta) => console.error(`[integration] ${m}`, meta ?? ""),
};

export function toPublic(
  row: IntegrationInstanceRow,
  credentials: Record<string, unknown> | null,
): PublicIntegrationInstance {
  const mod = getModule(row.module_id);
  const credentialsSet: Record<string, boolean> = {};
  for (const field of mod?.manifest.credentialFields ?? []) {
    const value = credentials?.[field.name];
    credentialsSet[field.name] = typeof value === "string" && value.length > 0;
  }
  return {
    id: row.id,
    moduleId: row.module_id,
    moduleName: mod?.manifest.name ?? row.module_id,
    name: row.name,
    enabled: row.enabled,
    config: row.config,
    healthStatus: row.health_status,
    healthMessage: row.health_message,
    healthCheckedAt: row.health_checked_at?.toISOString() ?? null,
    pollIntervalSeconds: row.poll_interval_seconds,
    lastPolledAt: row.last_polled_at?.toISOString() ?? null,
    lastPollError: row.last_poll_error,
    credentialsSet,
  };
}

export async function listInstances(): Promise<IntegrationInstanceRow[]> {
  return query<IntegrationInstanceRow>(
    `select id, module_id, name, enabled, config, health_status, health_message,
            health_checked_at, poll_interval_seconds, last_polled_at, last_poll_error,
            created_at, updated_at
       from integration_instances
      order by module_id, name`,
  );
}

export async function listEnabledInstances(): Promise<IntegrationInstanceRow[]> {
  return query<IntegrationInstanceRow>(
    `select i.id, i.module_id, i.name, i.enabled, i.config, i.health_status,
            i.health_message, i.health_checked_at, i.poll_interval_seconds,
            i.last_polled_at, i.last_poll_error, i.created_at, i.updated_at
       from integration_instances i
       join modules m on m.module_id = i.module_id and m.enabled = true
      where i.enabled = true
      order by i.name`,
  );
}

export async function getInstance(
  id: string,
): Promise<IntegrationInstanceRow | null> {
  const rows = await query<IntegrationInstanceRow>(
    `select id, module_id, name, enabled, config, health_status, health_message,
            health_checked_at, poll_interval_seconds, last_polled_at, last_poll_error,
            created_at, updated_at
       from integration_instances where id = $1`,
    [id],
  );
  return rows[0] ?? null;
}

/** Decrypt stored credentials. Throws `DecryptionError`; never serialize the result. */
async function loadCredentials(id: string): Promise<Record<string, unknown>> {
  const rows = await query<{ credentials_encrypted: string | null }>(
    `select credentials_encrypted from integration_instances where id = $1`,
    [id],
  );
  const payload = rows[0]?.credentials_encrypted;
  return payload ? decryptJson<Record<string, unknown>>(payload) : {};
}

/** For display: unreadable credentials count as not set. */
export async function getInstanceCredentials(id: string): Promise<Record<string, unknown>> {
  try {
    return await loadCredentials(id);
  } catch (err) {
    if (!(err instanceof DecryptionError)) throw err;
    console.error(`[integration] instance ${id}: ${err.message}`);
    return {};
  }
}

function moduleFor(moduleId: string): IntegrationProvider {
  const mod = getModule(moduleId);
  if (!mod) throw new ValidationError({ moduleId: `Unknown integration module: ${moduleId}` });
  return mod;
}

/** Build the context passed to provider methods, decrypting credentials. */
export async function buildProviderContext(
  row: IntegrationInstanceRow,
  options: {
    signal?: AbortSignal;
    /** Validated settings to use instead of the stored ones. */
    overrides?: { config: Record<string, unknown>; credentials: Record<string, unknown> };
  } = {},
): Promise<ProviderContext> {
  const { signal, overrides } = options;
  const credentials = overrides?.credentials ?? (await loadCredentials(row.id));
  return {
    instanceId: row.id,
    instanceName: row.name,
    config: overrides?.config ?? row.config,
    credentials,
    logger,
    signal,
  };
}

export interface CreateInstanceInput {
  moduleId: string;
  name: string;
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
  enabled?: boolean;
  pollIntervalSeconds?: number | null;
}

export async function createInstance(
  input: CreateInstanceInput,
): Promise<IntegrationInstanceRow> {
  const mod = moduleFor(input.moduleId);
  const validation = mod.validateConfig({
    config: input.config,
    credentials: input.credentials,
  });
  if (!validation.ok) {
    throw new ValidationError(validation.errors ?? {});
  }
  const rows = await query<IntegrationInstanceRow>(
    `insert into integration_instances
       (module_id, name, config, credentials_encrypted, enabled, poll_interval_seconds)
     values ($1, $2, $3, $4, $5, $6)
     returning id, module_id, name, enabled, config, health_status, health_message,
               health_checked_at, poll_interval_seconds, last_polled_at, last_poll_error,
               created_at, updated_at`,
    [
      input.moduleId,
      input.name,
      JSON.stringify(validation.config ?? input.config),
      encryptJson(input.credentials),
      input.enabled ?? true,
      input.pollIntervalSeconds ?? null,
    ],
  );
  return rows[0];
}

export interface UpdateInstanceInput {
  name?: string;
  config?: Record<string, unknown>;
  /** Only the fields present are updated; omitted secrets are preserved. */
  credentials?: Record<string, unknown>;
  enabled?: boolean;
  pollIntervalSeconds?: number | null;
}

/**
 * Settings of a saved instance with a form applied on top, validated. Stored
 * secrets are only carried over while they still go to the same address.
 */
export async function resolveSettings(
  existing: IntegrationInstanceRow,
  input: Pick<UpdateInstanceInput, "config" | "credentials">,
): Promise<{ config: Record<string, unknown>; credentials: Record<string, unknown> }> {
  const mod = moduleFor(existing.module_id);
  let config = input.config ?? existing.config;
  const redirected = mod.redirectsSecrets
    ? mod.redirectsSecrets(existing.config, config)
    : !isDeepStrictEqual(existing.config, config);
  const merged = mergeCredentials({
    fields: mod.manifest.credentialFields,
    stored: await getInstanceCredentials(existing.id),
    submitted: input.credentials,
    redirected,
  });
  if (!merged.ok) throw new ValidationError(merged.errors);

  const validation = mod.validateConfig({ config, credentials: merged.credentials });
  if (!validation.ok) throw new ValidationError(validation.errors ?? {});
  config = validation.config ?? config;
  return { config, credentials: merged.credentials };
}

export async function updateInstance(
  id: string,
  input: UpdateInstanceInput,
): Promise<IntegrationInstanceRow> {
  const existing = await getInstance(id);
  if (!existing) throw new NotFoundError("Integration not found.");

  const settings = input.config || input.credentials ? await resolveSettings(existing, input) : null;

  const rows = await query<IntegrationInstanceRow>(
    `update integration_instances
        set name = coalesce($2, name),
            config = coalesce($3, config),
            credentials_encrypted = coalesce($4, credentials_encrypted),
            enabled = coalesce($5, enabled),
            poll_interval_seconds = $6,
            updated_at = now()
      where id = $1
      returning id, module_id, name, enabled, config, health_status, health_message,
                health_checked_at, poll_interval_seconds, last_polled_at, last_poll_error,
                created_at, updated_at`,
    [
      id,
      input.name ?? null,
      settings ? JSON.stringify(settings.config) : null,
      settings && input.credentials ? encryptJson(settings.credentials) : null,
      input.enabled ?? null,
      input.pollIntervalSeconds === undefined
        ? existing.poll_interval_seconds
        : input.pollIntervalSeconds,
    ],
  );
  return rows[0];
}

export async function deleteInstance(id: string): Promise<void> {
  await query(`delete from integration_instances where id = $1`, [id]);
}

export async function setInstanceEnabled(
  id: string,
  enabled: boolean,
): Promise<void> {
  await query(
    `update integration_instances set enabled = $2, updated_at = now() where id = $1`,
    [id, enabled],
  );
}

export async function recordHealth(
  id: string,
  health: HealthReport,
): Promise<void> {
  await query(
    `update integration_instances
        set health_status = $2, health_message = $3, health_checked_at = now()
      where id = $1`,
    [id, health.status, health.message ?? null],
  );
}

export async function recordPollResult(
  id: string,
  error: string | null,
): Promise<void> {
  await query(
    `update integration_instances
        set last_polled_at = now(), last_poll_error = $2
      where id = $1`,
    [id, error],
  );
}

/* ------------------------------------------------------------------------- */
/* Module enable/disable                                                     */
/* ------------------------------------------------------------------------- */

export async function listModuleStates(): Promise<
  Array<{
    id: string;
    enabled: boolean;
    version: string;
    installedAt: Date;
    instanceCount: number;
  }>
> {
  const rows = await query<{
    module_id: string;
    enabled: boolean;
    version: string;
    installed_at: Date;
    instance_count: string;
  }>(
    `select m.module_id, m.enabled, m.version, m.installed_at,
            (select count(*)::text from integration_instances i where i.module_id = m.module_id) as instance_count
       from modules m`,
  );
  return rows.map((r) => ({
    id: r.module_id,
    enabled: r.enabled,
    version: r.version,
    installedAt: r.installed_at,
    instanceCount: Number.parseInt(r.instance_count, 10),
  }));
}

/** Ensure every registered module has a row, so the UI can list all modules. */
export async function syncModuleRegistry(): Promise<void> {
  for (const mod of listModules()) {
    await query(
      `insert into modules (module_id, version, enabled)
       values ($1, $2, $3)
       on conflict (module_id) do update set version = excluded.version`,
      [
        mod.manifest.id,
        mod.manifest.version,
        mod.manifest.id !== "example-http",
      ],
    );
  }
}

export async function setModuleEnabled(
  moduleId: string,
  enabled: boolean,
): Promise<void> {
  moduleFor(moduleId);
  await query(
    `insert into modules (module_id, enabled, version)
     values ($1, $2, $3)
     on conflict (module_id) do update set enabled = excluded.enabled, updated_at = now()`,
    [moduleId, enabled, getModule(moduleId)?.manifest.version ?? "0.0.0"],
  );
}

/** Module ids that are registered and enabled, for nav and widget gating. */
export async function enabledModuleIds(): Promise<string[]> {
  const rows = await query<{ module_id: string }>(
    `select module_id from modules where enabled = true`,
  );
  const registered = new Set(listModules().map((m) => m.manifest.id));
  return rows.map((r) => r.module_id).filter((id) => registered.has(id));
}

export async function getModuleProvider(
  moduleId: string,
): Promise<IntegrationProvider | undefined> {
  return getModule(moduleId);
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                     */
/* ------------------------------------------------------------------------- */

export class ValidationError extends Error {
  constructor(readonly errors: Record<string, string>) {
    super("Validation failed.");
    this.name = "ValidationError";
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NotFoundError";
  }
}
