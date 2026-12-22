import "server-only";
import { getModule } from "@/lib/modules/registry";
import {
  buildProviderContext,
  listEnabledInstances,
  recordHealth,
  recordPollResult,
  type IntegrationInstanceRow,
} from "@/lib/modules/integrations";
import { recordEvents } from "@/lib/events/service";
import {
  insertSamples,
  pruneOldAuditEntries,
  pruneOldEvents,
  pruneOldSamples,
  pruneSnapshots,
  upsertSnapshots,
  type MetricSampleInput,
} from "@/lib/metrics/store";
import { evaluateAlerts, type AlertTransition } from "@/lib/alerts/engine";
import { dispatchNotifications } from "@/lib/alerts/notifications";
import { getSettings } from "@/lib/settings/service";
import { pruneExpiredSessions } from "@/lib/auth/session";
import { publish, setLastTick, getLastTick } from "@/lib/metrics/live";
import type { HealthReport } from "@/lib/modules/types";

/**
 * Metrics poller.
 *
 * One cycle: for every enabled instance, ask its provider for the current
 * normalized state, persist samples and snapshots, record events, then
 * evaluate alerts. A failing integration is isolated — it records a health
 * problem and the cycle continues with the others.
 *
 * Collection for different instances runs concurrently, but each cycle is
 * guarded so a slow integration cannot stack overlapping runs.
 */

export interface PollResult {
  instanceId: string;
  instanceName: string;
  ok: boolean;
  resourceCount: number;
  sampleCount: number;
  durationMs: number;
  error?: string;
}

export interface PollCycleResult {
  startedAt: string;
  durationMs: number;
  results: PollResult[];
  alertsFired: number;
  alertsResolved: number;
}

/** Per-instance health check cadence: every fifth cycle by default. */
const HEALTH_CHECK_EVERY_N_CYCLES = 5;
/** How often the scheduler looks for due instances; 5 s is the shortest interval. */
const TICK_MS = 5_000;
/** Retention cleanup runs on a slow timer rather than every cycle. */
const MAINTENANCE_EVERY_N_CYCLES = 120;

declare global {
  var __infraPollState:
    | {
        running: boolean;
        cycle: number;
        lastResult: PollCycleResult | null;
        lastError: string | null;
        /** When each instance was last asked for data, for its own interval. */
        lastStarted: Map<string, number>;
        lastCycleStarted: number;
      }
    | undefined;
}

function state() {
  if (!globalThis.__infraPollState) {
    globalThis.__infraPollState = {
      running: false,
      cycle: 0,
      lastResult: null,
      lastError: null,
      lastStarted: new Map(),
      lastCycleStarted: 0,
    };
  }
  return globalThis.__infraPollState;
}

export function pollerStatus(): {
  running: boolean;
  cycle: number;
  lastResult: PollCycleResult | null;
  lastError: string | null;
  lastTick: { at: string; instanceIds: string[] } | null;
} {
  const s = state();
  return {
    running: s.running,
    cycle: s.cycle,
    lastResult: s.lastResult,
    lastError: s.lastError,
    lastTick: getLastTick(),
  };
}

/** Collect a single instance and persist everything it reported. */
async function pollInstance(row: IntegrationInstanceRow): Promise<PollResult> {
  const started = Date.now();
  const result: PollResult = {
    instanceId: row.id,
    instanceName: row.name,
    ok: false,
    resourceCount: 0,
    sampleCount: 0,
    durationMs: 0,
  };

  const mod = getModule(row.module_id);
  if (!mod) {
    result.error = `Module "${row.module_id}" is not registered in this build.`;
    result.durationMs = Date.now() - started;
    await recordPollResult(row.id, result.error);
    return result;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60_000);

  try {
    const ctx = await buildProviderContext(row, { signal: controller.signal });
    const snapshot = await mod.collect(ctx);
    const now = new Date();

    // Normalized per-resource metrics -> time-series samples.
    const samples: MetricSampleInput[] = [];
    for (const resource of snapshot.resources) {
      for (const [metric, value] of Object.entries(resource.metrics)) {
        if (typeof value !== "number" || !Number.isFinite(value)) continue;
        samples.push({
          integrationInstanceId: row.id,
          kind: resource.kind,
          scopeId: resource.scopeId,
          metric,
          value,
          unit: resource.units?.[metric] ?? null,
          recordedAt: now,
        });
      }
    }

    // Integration-level rollup metrics are stored under the synthetic scope
    // `__integration__` so they never collide with a real resource id.
    for (const metric of snapshot.metrics ?? []) {
      if (!Number.isFinite(metric.value)) continue;
      samples.push({
        integrationInstanceId: row.id,
        kind: "node",
        scopeId: "__integration__",
        metric: metric.metric,
        value: metric.value,
        unit: metric.unit ?? null,
        recordedAt: now,
      });
    }

    await insertSamples(samples);
    result.sampleCount = samples.length;

    await upsertSnapshots(row.id, snapshot.resources, now);
    // Drop snapshots for objects that disappeared upstream.
    await pruneSnapshots(
      row.id,
      snapshot.resources.map((r) => `${r.kind}:${r.scopeId}`),
    );
    result.resourceCount = snapshot.resources.length;

    if (snapshot.events?.length) {
      await recordEvents(row.id, snapshot.events);
    }

    // A successful collection is itself a health signal.
    const health: HealthReport = {
      status: "healthy",
      message: `${snapshot.resources.length} resources collected.`,
      latencyMs: Date.now() - started,
    };
    await recordHealth(row.id, health);
    await recordPollResult(row.id, null);
    result.ok = true;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown collection error";
    result.error = message;
    await recordPollResult(row.id, message);
    // Surface the failure in the event feed and mark the integration unhealthy.
    await recordEvents(row.id, [
      {
        severity: "error",
        category: "integration",
        title: `Collection failed for ${row.name}`,
        message,
        fingerprint: `poll-failed:${row.id}`,
      },
    ]).catch(() => undefined);
    await recordHealth(row.id, {
      status: "unreachable",
      message,
      latencyMs: Date.now() - started,
    }).catch(() => undefined);
  } finally {
    clearTimeout(timeout);
    result.durationMs = Date.now() - started;
  }
  return result;
}

/** Deliver alert changes in order. A failing channel must not stop the others. */
async function notifyTransitions(transitions: AlertTransition[], timestamp: Date): Promise<void> {
  for (const transition of transitions) {
    try {
      await dispatchNotifications({ ...transition, timestamp });
    } catch (err) {
      console.error(
        "[poller] notification dispatch failed:",
        err instanceof Error ? err.message : err,
      );
    }
  }
}

/** The instances whose own interval, or the global default, has elapsed. */
export function dueInstances<T extends { id: string; poll_interval_seconds: number | null }>(
  instances: T[],
  lastStarted: ReadonlyMap<string, number>,
  defaultIntervalSeconds: number,
  now: number,
): T[] {
  return instances.filter((row) => {
    const last = lastStarted.get(row.id);
    const interval = (row.poll_interval_seconds ?? defaultIntervalSeconds) * 1000;
    // Timers drift by a few milliseconds; do not lose a whole tick to that.
    return last === undefined || now - last >= interval - TICK_MS / 2;
  });
}

/**
 * Run one polling cycle. By default it covers every enabled instance; the
 * scheduler passes `onlyDue` so each instance keeps its own interval.
 */
export async function runPollCycle(
  options: { onlyDue?: boolean } = {},
): Promise<PollCycleResult> {
  const s = state();
  const previous = () =>
    s.lastResult ?? {
      startedAt: new Date().toISOString(),
      durationMs: 0,
      results: [],
      alertsFired: 0,
      alertsResolved: 0,
    };
  if (s.running) return previous();
  s.running = true;
  const startedAt = new Date();
  const started = Date.now();

  try {
    const settings = await getSettings();
    const enabled = await listEnabledInstances();
    let instances = enabled;
    if (options.onlyDue) {
      const defaultSeconds = settings.defaultPollIntervalSeconds;
      instances = dueInstances(enabled, s.lastStarted, defaultSeconds, started);
      // Alerts and maintenance still need a cycle when no integration is due.
      const cycleDue = started - s.lastCycleStarted >= defaultSeconds * 1000 - TICK_MS / 2;
      if (instances.length === 0 && !cycleDue) return previous();
    }
    s.lastCycleStarted = started;
    for (const row of instances) s.lastStarted.set(row.id, started);

    // Collect concurrently; each instance is independent.
    const results = await Promise.all(instances.map((row) => pollInstance(row)));

    const healthyIds = results.filter((r) => r.ok).map((r) => r.instanceId);

    // Alerts are evaluated after all samples are written so a rule never sees
    // a half-updated view.
    let alertsFired = 0;
    let alertsResolved = 0;
    if (settings.alertEvaluationEnabled) {
      try {
        const alertResult = await evaluateAlerts();
        alertsFired = alertResult.fired;
        alertsResolved = alertResult.resolved;
        // Not awaited: an unreachable channel must not delay the next collection.
        void notifyTransitions(alertResult.transitions, startedAt);
      } catch (err) {
        console.error(
          "[poller] alert evaluation failed:",
          err instanceof Error ? err.message : err,
        );
      }
    }

    s.cycle += 1;

    // Periodic health checks on a slower cadence than collection.
    if (s.cycle % HEALTH_CHECK_EVERY_N_CYCLES === 0) {
      void runHealthChecks(enabled);
    }

    // Retention and cleanup.
    if (s.cycle % MAINTENANCE_EVERY_N_CYCLES === 1) {
      void runMaintenance();
    }

    const cycleResult: PollCycleResult = {
      startedAt: startedAt.toISOString(),
      durationMs: Date.now() - started,
      results,
      alertsFired,
      alertsResolved,
    };
    s.lastResult = cycleResult;
    s.lastError = null;
    setLastTick(healthyIds);
    publish({
      type: "tick",
      at: new Date().toISOString(),
      instanceIds: healthyIds,
      payload: {
        resources: results.reduce((acc, r) => acc + r.resourceCount, 0),
        alertsFired,
        alertsResolved,
      },
    });
    return cycleResult;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Poll cycle failed";
    s.lastError = message;
    console.error("[poller] cycle failed:", message);
    throw err;
  } finally {
    s.running = false;
  }
}

/** Health-check every enabled instance, independent of collection. */
export async function runHealthChecks(
  instances?: IntegrationInstanceRow[],
): Promise<Array<{ instanceId: string; health: HealthReport }>> {
  const rows = instances ?? (await listEnabledInstances());
  const out: Array<{ instanceId: string; health: HealthReport }> = [];
  await Promise.all(
    rows.map(async (row) => {
      const mod = getModule(row.module_id);
      if (!mod) return;
      try {
        const ctx = await buildProviderContext(row);
        const health = await mod.checkHealth(ctx);
        await recordHealth(row.id, health);
        out.push({ instanceId: row.id, health });
      } catch (err) {
        const health: HealthReport = {
          status: "unreachable",
          message: err instanceof Error ? err.message : "Health check failed",
        };
        await recordHealth(row.id, health).catch(() => undefined);
        out.push({ instanceId: row.id, health });
      }
    }),
  );
  publish({
    type: "health",
    at: new Date().toISOString(),
    instanceIds: out.map((o) => o.instanceId),
  });
  return out;
}

/** Retention cleanup and session pruning. */
export async function runMaintenance(): Promise<void> {
  try {
    const { retentionDays } = await getSettings();
    const [samples, events, audits, sessions] = await Promise.all([
      pruneOldSamples(retentionDays),
      pruneOldEvents(retentionDays),
      pruneOldAuditEntries(Math.max(retentionDays, 90)),
      pruneExpiredSessions(),
    ]);
    if (samples + events + audits + sessions > 0) {
      console.info(
        `[maintenance] pruned ${samples} samples, ${events} events, ${audits} audit rows, ${sessions} sessions`,
      );
    }
  } catch (err) {
    console.error(
      "[maintenance] failed:",
      err instanceof Error ? err.message : err,
    );
  }
}

/* ------------------------------------------------------------------------- */
/* Scheduler                                                                  */
/* ------------------------------------------------------------------------- */

declare global {
  var __infraPollerTimer: NodeJS.Timeout | undefined;
}

/**
 * Start the embedded poller.
 *
 * Runs inside the Next.js server process for single-instance deployments. The
 * default interval comes from the settings page; per-instance overrides are
 * honoured by skipping an instance that was polled too recently.
 */
export function startEmbeddedPoller(): void {
  if (globalThis.__infraPollerTimer) return;
  console.info("[poller] starting embedded poller");

  const tick = () => {
    void runPollCycle({ onlyDue: true }).catch(() => undefined);
  };
  // Delay the first cycle so the server finishes booting first.
  setTimeout(tick, 3_000);
  globalThis.__infraPollerTimer = setInterval(tick, TICK_MS);
}

export function stopEmbeddedPoller(): void {
  if (globalThis.__infraPollerTimer) {
    clearInterval(globalThis.__infraPollerTimer);
    globalThis.__infraPollerTimer = undefined;
  }
}

export function isEmbeddedPollerRunning(): boolean {
  return globalThis.__infraPollerTimer !== undefined;
}
