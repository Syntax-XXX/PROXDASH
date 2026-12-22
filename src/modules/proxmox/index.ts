import "server-only";
import {
  ProxmoxApiError,
  ProxmoxClient,
  type ProxmoxClusterResource,
  type ProxmoxGuestSummary,
  type ProxmoxNodeStatus,
  type ProxmoxNodeStorage,
  type ProxmoxRrdPoint,
  type ProxmoxTimeframe,
} from "./client";
import { parseEndpoint } from "./endpoint";
import { normalizeProxmoxHistory } from "./history";
import type {
  CollectedSnapshot,
  FieldDescriptor,
  HealthReport,
  HistoryQuery,
  HistorySeries,
  IntegrationProvider,
  ModuleManifest,
  NormalizedEvent,
  NormalizedResource,
  ProviderContext,
  ResourceKind,
  ValidationResult,
} from "@/lib/modules/types";

/* ------------------------------------------------------------------------- */
/* Manifest                                                                   */
/* ------------------------------------------------------------------------- */

const configFields: FieldDescriptor[] = [
  {
    name: "host",
    label: "Host",
    type: "text",
    required: true,
    placeholder: "pve.example.com or 10.0.0.10",
    help: "Hostname or IP of any cluster node; host:port works too. One node is enough to read the whole cluster.",
  },
  {
    name: "port",
    label: "API port",
    type: "number",
    default: 8006,
    help: "Proxmox VE defaults to 8006.",
  },
  {
    name: "realm",
    label: "Realm",
    type: "select",
    default: "pam",
    options: [
      { value: "pam", label: "Linux PAM (pam)" },
      { value: "pve", label: "Proxmox VE (pve)" },
      { value: "pbs", label: "Proxmox Backup (pbs)" },
    ],
    help: "Used when building the authentication identity.",
  },
  {
    name: "authMethod",
    label: "Authentication",
    type: "select",
    default: "token",
    options: [
      { value: "token", label: "API token (recommended)" },
      { value: "password", label: "Username and password" },
    ],
  },
  {
    name: "insecureTls",
    label: "Allow self-signed certificate",
    type: "boolean",
    default: false,
    help: "Proxmox ships a self-signed certificate. Enable only for endpoints you trust.",
  },
  {
    name: "verifyOnly",
    label: "Connection label",
    type: "text",
    placeholder: "Optional note, e.g. Production cluster",
    help: "Shown in the UI to distinguish multiple connections.",
  },
];

const credentialFields: FieldDescriptor[] = [
  {
    name: "tokenId",
    label: "Token ID",
    type: "text",
    placeholder: "monitoring",
    help: "The part after the `!` in `user@realm!tokenid`.",
  },
  {
    name: "tokenSecret",
    label: "Token secret",
    type: "password",
    secret: true,
    help: "Shown once when the token is created. Stored encrypted and never returned to the browser.",
  },
  {
    name: "username",
    label: "Username",
    type: "text",
    placeholder: "monitor@pve",
    help: "Required for password authentication. For token auth, the user the token belongs to.",
  },
  {
    name: "password",
    label: "Password",
    type: "password",
    secret: true,
    help: "Only used for password authentication.",
  },
];

const manifest: ModuleManifest = {
  id: "proxmox",
  name: "Proxmox VE",
  version: "1.0.0",
  description:
    "Monitor Proxmox VE clusters: nodes, QEMU virtual machines, LXC containers, and storage. Read-only.",
  author: "Core Team",
  icon: "Server",
  category: "virtualization",
  capabilities: [
    "nodes",
    "virtual-machines",
    "containers",
    "storage",
    // Node and guest network throughput is reported as net_in/net_out rates,
    // so the network widgets and views apply to this module too.
    "network",
    "history",
    "events",
    "metrics",
    "read-only",
  ],
  configFields,
  credentialFields,
  defaultPollIntervalSeconds: 30,
  // The Proxmox REST API exposes no temperature sensor reading, so the metric
  // is declared unsupported rather than shown as an empty or invented value.
  unsupportedMetrics: ["temperature"],
  docsUrl: "https://pve.proxmox.com/pve-docs/api-viewer/",
};

/* ------------------------------------------------------------------------- */
/* Config helpers                                                             */
/* ------------------------------------------------------------------------- */

interface ProxmoxConfig {
  host: string;
  port: number;
  realm: string;
  authMethod: "token" | "password";
  insecureTls: boolean;
  verifyOnly?: string;
}

interface ProxmoxCreds {
  tokenId?: string;
  tokenSecret?: string;
  username?: string;
  password?: string;
}

function readConfig(config: Record<string, unknown>): ProxmoxConfig {
  const endpoint = parseEndpoint(config.host, config.port);
  // Only a connection saved by an older version can get here with a bad address.
  if (!endpoint.ok) throw new ProxmoxApiError(endpoint.error);
  return {
    host: endpoint.host,
    port: endpoint.port,
    realm: String(config.realm ?? "pam"),
    authMethod: config.authMethod === "password" ? "password" : "token",
    insecureTls: config.insecureTls === true,
    verifyOnly: config.verifyOnly ? String(config.verifyOnly) : undefined,
  };
}

function readCreds(credentials: Record<string, unknown>): ProxmoxCreds {
  const str = (v: unknown) => {
    const s = v === undefined || v === null ? "" : String(v).trim();
    return s.length > 0 ? s : undefined;
  };
  return {
    tokenId: str(credentials.tokenId),
    tokenSecret: str(credentials.tokenSecret),
    username: str(credentials.username),
    password: str(credentials.password),
  };
}

/**
 * Build the Proxmox authentication identity.
 *
 * Proxmox expects `user@realm!tokenid` for token auth. Users often paste the
 * full token id or omit the realm, so both are normalized here rather than
 * making the UI strict.
 */
function buildIdentity(cfg: ProxmoxConfig, creds: ProxmoxCreds): string | undefined {
  const raw = creds.username;
  if (!raw) return undefined;
  const withRealm = raw.includes("@") ? raw : `${raw}@${cfg.realm}`;
  if (cfg.authMethod !== "token") return withRealm;
  if (withRealm.includes("!")) return withRealm;
  return creds.tokenId ? `${withRealm}!${creds.tokenId}` : withRealm;
}

/** Call `run` with a client whose connections are closed afterwards. */
async function withClient<T>(
  ctx: ProviderContext,
  run: (client: ProxmoxClient) => Promise<T>,
): Promise<T> {
  const client = createClient(ctx);
  try {
    return await run(client);
  } finally {
    client.close();
  }
}

function createClient(ctx: ProviderContext): ProxmoxClient {
  const cfg = readConfig(ctx.config);
  const creds = readCreds(ctx.credentials);
  const identity = buildIdentity(cfg, creds);
  return new ProxmoxClient({
    host: cfg.host,
    port: cfg.port,
    insecureTls: cfg.insecureTls,
    signal: ctx.signal,
    credentials:
      cfg.authMethod === "password"
        ? { username: identity ?? creds.username, password: creds.password }
        : { username: identity, tokenSecret: creds.tokenSecret },
  });
}

function failureMessage(err: unknown): string {
  if (err instanceof ProxmoxApiError) return err.message;
  if (err instanceof Error) return err.message;
  return "Unknown error";
}

/* ------------------------------------------------------------------------- */
/* Counter-rate tracking                                                      */
/* ------------------------------------------------------------------------- */

/**
 * Proxmox reports network and disk I/O as monotonic byte counters since the
 * guest started. Charts and alert rules need rates, so consecutive samples are
 * differenced here.
 *
 * State is process-local and keyed by instance. After a restart the first poll
 * simply omits rate metrics rather than reporting a fabricated zero.
 */
interface CounterSample {
  at: number;
  values: Record<string, number>;
}

const rateState = new Map<string, Map<string, CounterSample>>();

function computeRates(
  instanceId: string,
  scopeId: string,
  now: number,
  counters: Record<string, number | undefined>,
): Record<string, number> {
  let byInstance = rateState.get(instanceId);
  if (!byInstance) {
    byInstance = new Map();
    rateState.set(instanceId, byInstance);
  }
  const key = scopeId;
  const previous = byInstance.get(key);
  const current: Record<string, number> = {};
  for (const [name, value] of Object.entries(counters)) {
    if (typeof value === "number" && Number.isFinite(value)) current[name] = value;
  }

  const rates: Record<string, number> = {};
  if (previous) {
    const dtSeconds = (now - previous.at) / 1000;
    // Ignore gaps that are too small (division noise) or too large (counter
    // reset or a long outage would produce a meaningless average).
    if (dtSeconds >= 1 && dtSeconds <= 3600) {
      for (const [name, value] of Object.entries(current)) {
        const before = previous.values[name];
        if (typeof before !== "number") continue;
        const delta = value - before;
        // A negative delta means the guest restarted and the counter reset.
        if (delta < 0) continue;
        rates[name] = delta / dtSeconds;
      }
    }
  }
  byInstance.set(key, { at: now, values: current });
  return rates;
}

/** Drop cached counters for an instance, e.g. after it is deleted. */
export function resetProxmoxRateState(instanceId?: string): void {
  if (instanceId) rateState.delete(instanceId);
  else rateState.clear();
}

/* ------------------------------------------------------------------------- */
/* Normalization                                                              */
/* ------------------------------------------------------------------------- */

function guestStatus(status: string | undefined): NormalizedResource["status"] {
  if (status === "running") return "running";
  if (status === "stopped") return "stopped";
  if (status === "paused" || status === "suspended") return "stopped";
  return "unknown";
}

/**
 * Read a Proxmox boolean.
 *
 * The API schema type is `boolean`, but Proxmox serializes it as an integer in
 * JSON responses (`online: 1`), and some fields arrive as the strings `"1"` /
 * `"0"`. Comparing against `true` alone would silently report every node as
 * offline, so every flag is funnelled through here.
 */
function flag(value: unknown): boolean | undefined {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (value === "1" || value === "true") return true;
  if (value === "0" || value === "false") return false;
  return undefined;
}

function bytes(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** Latest non-null value for a metric in an RRD series. */
function lastRrdValue(points: ProxmoxRrdPoint[], metric: string): number | undefined {
  for (let i = points.length - 1; i >= 0; i -= 1) {
    const v = points[i]?.[metric];
    if (typeof v === "number" && Number.isFinite(v)) return v;
  }
  return undefined;
}

function nodeResource(
  name: string,
  online: boolean,
  status: ProxmoxNodeStatus | undefined,
  rrd: ProxmoxRrdPoint[],
  extra: { level?: string; ip?: string },
): NormalizedResource {
  const metrics: Record<string, number> = {};
  const units: Record<string, string> = {};

  const cpu = number(status?.cpu) ?? lastRrdValue(rrd, "cpu");
  if (cpu !== undefined) metrics.cpu = cpu;

  const cores = number(status?.cpuinfo?.cores) ?? number(status?.cpuinfo?.cpus);
  if (cores !== undefined) metrics.cpu_cores = cores;

  // Memory: prefer the status endpoint, fall back to RRD when a node is
  // unreachable for a full status read.
  const memUsed = bytes(status?.memory?.used) ?? lastRrdValue(rrd, "memused");
  const memTotal = bytes(status?.memory?.total) ?? lastRrdValue(rrd, "memtotal");
  if (memUsed !== undefined) metrics.mem_used = memUsed;
  if (memTotal !== undefined) metrics.mem_total = memTotal;
  const memFree = bytes(status?.memory?.free);
  if (memFree !== undefined) metrics.mem_free = memFree;

  // Swap: the status endpoint does not document it, but Proxmox returns it in
  // practice and RRD always carries it. Read defensively.
  const swapUsed = bytes(status?.swap?.used) ?? lastRrdValue(rrd, "swapused");
  const swapTotal = bytes(status?.swap?.total) ?? lastRrdValue(rrd, "swaptotal");
  if (swapUsed !== undefined) metrics.swap_used = swapUsed;
  if (swapTotal !== undefined) metrics.swap_total = swapTotal;

  const uptime = number(status?.uptime);
  if (uptime !== undefined) metrics.uptime = uptime;

  const loads = status?.loadavg;
  if (Array.isArray(loads) && loads.length >= 3) {
    const [l1, l5, l15] = loads.map((v) => Number.parseFloat(v));
    if (Number.isFinite(l1)) metrics.load1 = l1;
    if (Number.isFinite(l5)) metrics.load5 = l5;
    if (Number.isFinite(l15)) metrics.load15 = l15;
  }

  // Network and disk throughput: RRD stores these already normalized as rates.
  const netin = lastRrdValue(rrd, "netin");
  const netout = lastRrdValue(rrd, "netout");
  if (netin !== undefined) metrics.net_in = netin;
  if (netout !== undefined) metrics.net_out = netout;
  const diskread = lastRrdValue(rrd, "diskread");
  const diskwrite = lastRrdValue(rrd, "diskwrite");
  if (diskread !== undefined) metrics.disk_read = diskread;
  if (diskwrite !== undefined) metrics.disk_write = diskwrite;

  units.net_in = "B/s";
  units.net_out = "B/s";
  units.disk_read = "B/s";
  units.disk_write = "B/s";

  const rootfs = status?.rootfs;
  if (rootfs?.total) {
    metrics.disk_total = rootfs.total;
    if (rootfs.used !== undefined) metrics.disk_used = rootfs.used;
    if (rootfs.free !== undefined) metrics.disk_free = rootfs.free;
  }

  return {
    kind: "node",
    scopeId: name,
    name,
    parentScopeId: null,
    status: online ? "online" : "offline",
    metrics,
    units,
    attributes: {
      cpu_model: status?.cpuinfo?.model ?? null,
      cpu_sockets: status?.cpuinfo?.sockets ?? null,
      cpu_cores: status?.cpuinfo?.cores ?? null,
      cpu_threads: status?.cpuinfo?.cpus ?? null,
      architecture: status?.["current-kernel"]?.machine ?? null,
      kernel: status?.["current-kernel"]?.release ?? null,
      hypervisor_version: status?.pveversion ?? null,
      ip_address: extra.ip ?? null,
    },
    details: {
      bootMode: status?.["boot-info"]?.mode ?? null,
      secureBoot: status?.["boot-info"]?.secureboot ?? null,
      subscriptionLevel: extra.level ?? null,
    },
  };
}

function guestResource(
  kind: "vm" | "container",
  node: string,
  guest: ProxmoxGuestSummary | ProxmoxClusterResource,
  now: number,
  instanceId: string,
): NormalizedResource {
  const vmid = Number(guest.vmid);
  const scopeId = `${kind === "vm" ? "qemu" : "lxc"}:${vmid}`;
  const metrics: Record<string, number> = {};
  const units: Record<string, string> = {};

  const cpu = number(guest.cpu);
  if (cpu !== undefined) metrics.cpu = cpu;
  const cpus =
    number((guest as ProxmoxGuestSummary).cpus) ??
    number((guest as ProxmoxClusterResource).maxcpu);
  if (cpus !== undefined) metrics.cpu_cores = cpus;

  const mem = bytes(guest.mem);
  const maxmem = bytes(guest.maxmem);
  if (mem !== undefined) metrics.mem_used = mem;
  if (maxmem !== undefined) metrics.mem_total = maxmem;

  const maxswap = bytes((guest as ProxmoxGuestSummary).maxswap);
  if (maxswap !== undefined) metrics.swap_total = maxswap;

  const disk = bytes(guest.disk);
  const maxdisk = bytes(guest.maxdisk);
  if (disk !== undefined) metrics.disk_used = disk;
  if (maxdisk !== undefined) metrics.disk_total = maxdisk;

  const uptime = number(guest.uptime);
  if (uptime !== undefined) metrics.uptime = uptime;

  // Cumulative counters -> per-second rates. Requires two samples.
  const rates = computeRates(instanceId, scopeId, now, {
    net_in: number(guest.netin),
    net_out: number(guest.netout),
    disk_read: number(guest.diskread),
    disk_write: number(guest.diskwrite),
  });
  Object.assign(metrics, rates);
  if (rates.net_in !== undefined) units.net_in = "B/s";
  if (rates.net_out !== undefined) units.net_out = "B/s";
  if (rates.disk_read !== undefined) units.disk_read = "B/s";
  if (rates.disk_write !== undefined) units.disk_write = "B/s";

  return {
    kind,
    scopeId,
    name: guest.name?.trim() || `${kind === "vm" ? "VM" : "CT"} ${vmid}`,
    parentScopeId: node,
    status: guestStatus(guest.status),
    metrics,
    units,
    details: {
      vmid,
      node,
      template: flag(guest.template) === true,
      tags: guest.tags ? guest.tags.split(/[;,]/).map((t) => t.trim()).filter(Boolean) : [],
      lock: guest.lock ?? null,
      /** Cumulative byte counters, kept for detail views. */
      netInTotal: number(guest.netin) ?? null,
      netOutTotal: number(guest.netout) ?? null,
      diskReadTotal: number(guest.diskread) ?? null,
      diskWriteTotal: number(guest.diskwrite) ?? null,
    },
  };
}

function storageResources(
  node: string,
  storages: ProxmoxNodeStorage[],
): NormalizedResource[] {
  return storages.map((s) => {
    const metrics: Record<string, number> = {};
    const total = bytes(s.total);
    const used = bytes(s.used);
    const avail = bytes(s.avail);
    if (total !== undefined) metrics.disk_total = total;
    if (used !== undefined) metrics.disk_used = used;
    if (avail !== undefined) metrics.disk_free = avail;
    const fraction =
      number(s.used_fraction) ??
      (total && used !== undefined && total > 0 ? used / total : undefined);
    if (fraction !== undefined) metrics.disk_usage_percent = fraction * 100;

    const shared = flag(s.shared) === true;
    return {
      kind: "storage" as const,
      // Shared storage appears once per node in the API; keep one entry so
      // totals are not double counted, but retain the owning node for detail.
      scopeId: shared ? `storage:${s.storage}` : `storage:${node}:${s.storage}`,
      name: s.storage,
      parentScopeId: node,
      // `active` is only absent on some builds; absent is not the same as down.
      status: (flag(s.active) === false ? "offline" : "online") as NormalizedResource["status"],
      metrics,
      attributes: {
        storage_type: s.type ?? null,
      },
      details: {
        storageId: s.storage,
        content: s.content ? s.content.split(",") : [],
        shared,
        enabled: flag(s.enabled) !== false,
        node,
      },
    };
  });
}

/* ------------------------------------------------------------------------- */
/* Provider                                                                   */
/* ------------------------------------------------------------------------- */

/** Maps the app's time ranges onto Proxmox RRD timeframes. */
export function timeframeForRange(from: Date, to: Date): ProxmoxTimeframe {
  const hours = (to.getTime() - from.getTime()) / 3_600_000;
  if (hours <= 1.5) return "hour";
  if (hours <= 26) return "day";
  if (hours <= 24 * 8) return "week";
  if (hours <= 24 * 32) return "month";
  return "year";
}

const collect = (ctx: ProviderContext) => withClient(ctx, (client) => collectWith(client, ctx));

async function collectWith(
  client: ProxmoxClient,
  ctx: ProviderContext,
): Promise<CollectedSnapshot> {
  const now = Date.now();
  const events: NormalizedEvent[] = [];
  const resources: NormalizedResource[] = [];

  // 1. Cluster membership. This is the only call that lists offline nodes.
  const clusterStatus = await client.getClusterStatus();
  const nodeEntries = clusterStatus.filter((e) => e.type === "node");
  const onlineNodes = nodeEntries.filter((e) => flag(e.online) === true);

  // 2. Per-node status plus RRD-derived throughput, in parallel.
  const nodeResults = await Promise.all(
    nodeEntries.map(async (entry) => {
      const name = entry.name;
      if (flag(entry.online) !== true) {
        return { name, online: false, status: undefined, rrd: [] as ProxmoxRrdPoint[], entry };
      }
      try {
        const [status, rrd] = await Promise.all([
          client.getNodeStatus(name),
          client
            .getNodeRrdData(name, "hour", "AVERAGE")
            .catch(() => [] as ProxmoxRrdPoint[]),
        ]);
        return { name, online: true, status, rrd, entry };
      } catch (err) {
        // One unreachable node must not fail the whole poll. A refusal (for
        // example a missing permission) is an answer, so the node is not down.
        const answered =
          err instanceof ProxmoxApiError &&
          err.status !== undefined &&
          err.status >= 400 &&
          err.status < 500;
        events.push({
          severity: "warning",
          category: "integration",
          title: answered
            ? `Node ${name} refused the status request`
            : `Node ${name} did not respond`,
          message: failureMessage(err),
          scopeId: name,
          fingerprint: `proxmox:node-unreachable:${name}`,
        });
        return { name, online: answered, status: undefined, rrd: [] as ProxmoxRrdPoint[], entry };
      }
    }),
  );

  for (const result of nodeResults) {
    resources.push(
      nodeResource(result.name, result.online, result.status, result.rrd, {
        level: result.entry.level,
        ip: result.entry.ip,
      }),
    );
  }

  // 3. Guests and storage across the cluster in a single call.
  // Kinds that could not be read completely; the core keeps their last state.
  const incompleteKinds: ResourceKind[] = [];
  let clusterResources: ProxmoxClusterResource[] = [];
  try {
    clusterResources = await client.getClusterResources();
  } catch (err) {
    incompleteKinds.push("vm", "container");
    events.push({
      severity: "warning",
      category: "integration",
      title: "Could not read cluster resources",
      message: failureMessage(err),
      fingerprint: "proxmox:cluster-resources-failed",
    });
  }

  for (const res of clusterResources) {
    if (res.type === "qemu" && res.vmid !== undefined) {
      resources.push(
        guestResource("vm", res.node ?? "unknown", res, now, ctx.instanceId),
      );
    } else if (res.type === "lxc" && res.vmid !== undefined) {
      resources.push(
        guestResource("container", res.node ?? "unknown", res, now, ctx.instanceId),
      );
    }
  }

  // Storage is richer on the per-node endpoint (used_fraction, content types),
  // so read it per online node and collapse shared storage.
  const storageByScope = new Map<string, NormalizedResource>();
  const storageResults = await Promise.all(
    onlineNodes.map(async (entry) => {
      try {
        return await client.getNodeStorage(entry.name);
      } catch (err) {
        if (!incompleteKinds.includes("storage")) incompleteKinds.push("storage");
        events.push({
          severity: "warning",
          category: "integration",
          title: `Could not read the storage of node ${entry.name}`,
          message: failureMessage(err),
          scopeId: entry.name,
          fingerprint: `proxmox:storage-failed:${entry.name}`,
        });
        return [];
      }
    }),
  );
  for (let i = 0; i < onlineNodes.length; i += 1) {
    const nodeName = onlineNodes[i].name;
    for (const storage of storageResources(nodeName, storageResults[i])) {
      const existing = storageByScope.get(storage.scopeId);
      // For shared storage prefer the sample with the largest reported usage;
      // some nodes briefly report a zeroed view.
      if (
        !existing ||
        (storage.metrics.disk_used ?? 0) > (existing.metrics.disk_used ?? 0)
      ) {
        storageByScope.set(storage.scopeId, storage);
      }
    }
  }
  resources.push(...storageByScope.values());

  // 4. Integration-level rollup metrics.
  const nodeCount = resources.filter((r) => r.kind === "node").length;
  const onlineCount = resources.filter(
    (r) => r.kind === "node" && r.status === "online",
  ).length;
  const guestResources = resources.filter(
    (r) => r.kind === "vm" || r.kind === "container",
  );
  const runningCount = guestResources.filter((r) => r.status === "running").length;

  const rollup = [
    { metric: "guest_count", value: guestResources.length, unit: "" },
    { metric: "running_count", value: runningCount, unit: "" },
    { metric: "node_count", value: nodeCount, unit: "" },
    { metric: "node_online_count", value: onlineCount, unit: "" },
  ];

  return { resources, metrics: rollup, events, incompleteKinds };
}

async function testConnection(ctx: ProviderContext): Promise<HealthReport> {
  const started = Date.now();
  try {
    const [version, cluster] = await withClient(ctx, (client) =>
      Promise.all([client.getVersion(), client.getClusterStatus()]),
    );
    const nodes = cluster.filter((e) => e.type === "node");
    const online = nodes.filter((e) => flag(e.online) === true).length;
    return {
      status: "healthy",
      message: `Connected to Proxmox VE ${version.release} — ${online}/${nodes.length} nodes online.`,
      latencyMs: Date.now() - started,
      details: {
        version: version.version,
        release: version.release,
        nodes: nodes.length,
        nodesOnline: online,
      },
    };
  } catch (err) {
    const message = failureMessage(err);
    const misconfigured =
      err instanceof ProxmoxApiError && (err.status === 401 || err.status === 403);
    return {
      status: misconfigured ? "misconfigured" : "unreachable",
      message,
      latencyMs: Date.now() - started,
    };
  }
}

async function checkHealth(ctx: ProviderContext): Promise<HealthReport> {
  const started = Date.now();
  try {
    const cluster = await withClient(ctx, (client) => client.getClusterStatus());
    const nodes = cluster.filter((e) => e.type === "node");
    const offline = nodes.filter((e) => flag(e.online) !== true);
    const quorate = flag(cluster.find((e) => e.type === "cluster")?.quorate);
    return {
      status: offline.length > 0 ? "degraded" : "healthy",
      message:
        offline.length > 0
          ? `${offline.length} of ${nodes.length} nodes offline: ${offline.map((n) => n.name).join(", ")}`
          : `${nodes.length} nodes online${quorate === false ? " (cluster not quorate)" : ""}.`,
      latencyMs: Date.now() - started,
      details: {
        nodes: nodes.length,
        nodesOffline: offline.length,
        quorate: quorate ?? null,
      },
    };
  } catch (err) {
    const message = failureMessage(err);
    const misconfigured =
      err instanceof ProxmoxApiError && (err.status === 401 || err.status === 403);
    return {
      status: misconfigured ? "misconfigured" : "unreachable",
      message,
      latencyMs: Date.now() - started,
    };
  }
}

function validateConfig(input: {
  config: Record<string, unknown>;
  credentials: Record<string, unknown>;
}): ValidationResult {
  const errors: Record<string, string> = {};
  const endpoint = parseEndpoint(input.config.host, input.config.port);
  if (!endpoint.ok) errors[endpoint.field] = endpoint.error;
  const config = endpoint.ok
    ? { ...input.config, host: endpoint.host, port: endpoint.port }
    : { ...input.config, host: "invalid", port: undefined };
  const cfg = readConfig(config);
  const creds = readCreds(input.credentials);

  if (cfg.authMethod === "token") {
    if (!creds.tokenSecret) errors.tokenSecret = "Token secret is required for token authentication.";
    if (!creds.username) errors.username = "Token owner, e.g. monitor@pve, is required.";
    if (creds.username && !creds.username.includes("@") && !creds.username.includes("!")) {
      errors.username = `Include the realm, for example monitor@${cfg.realm}.`;
    }
  } else {
    if (!creds.username) errors.username = "Username is required.";
    if (!creds.password) errors.password = "Password is required.";
  }
  return { ok: Object.keys(errors).length === 0, errors, config };
}

/** The token goes to host and port; without verification, to anyone in between. */
function redirectsSecrets(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean {
  const from = parseEndpoint(before.host, before.port);
  const to = parseEndpoint(after.host, after.port);
  if (!from.ok || !to.ok) return true;
  return (
    from.host !== to.host ||
    from.port !== to.port ||
    (after.insecureTls === true && before.insecureTls !== true)
  );
}

const fetchHistory = (ctx: ProviderContext, query: HistoryQuery) =>
  withClient(ctx, (client) => historyWith(client, query));

async function historyWith(
  client: ProxmoxClient,
  query: HistoryQuery,
): Promise<HistorySeries[]> {
  const timeframe = timeframeForRange(query.from, query.to);

  // A node's scope id is the node name; guests and storage carry a prefix.
  if (query.resourceKind === "node") {
    const points = await client.getNodeRrdData(query.scopeId, timeframe, "AVERAGE");
    return normalizeProxmoxHistory("node", points, query);
  }
  if (query.resourceKind === "vm" || query.resourceKind === "container") {
    const vmid = Number.parseInt(query.scopeId.split(":")[1] ?? "", 10);
    if (!Number.isFinite(vmid)) return [];
    // The API path requires the owning node, which the scope id does not
    // carry, so resolve it from the cluster resource list.
    const resources = await client.getClusterResources();
    const found = resources.find(
      (r) =>
        r.vmid === vmid &&
        (query.resourceKind === "vm" ? r.type === "qemu" : r.type === "lxc"),
    );
    if (!found?.node) return [];
    const points =
      query.resourceKind === "vm"
        ? await client.getQemuRrdData(found.node, vmid, timeframe, "AVERAGE")
        : await client.getLxcRrdData(found.node, vmid, timeframe, "AVERAGE");
    return normalizeProxmoxHistory(query.resourceKind, points, query);
  }
  // Storage has no RRD series in the Proxmox API; history comes from the
  // metrics engine's own samples instead.
  return [];
}

export const proxmoxModule: IntegrationProvider = {
  manifest,
  validateConfig,
  redirectsSecrets,
  testConnection,
  checkHealth,
  collect,
  fetchHistory,
  onInstanceRemoved: resetProxmoxRateState,
  widgets: [
    {
      id: "proxmox.node-summary",
      title: "Proxmox nodes",
      description: "CPU, memory, and load for each Proxmox node.",
      defaultSize: { w: 6, h: 4 },
      minSize: { w: 4, h: 3 },
      requiresCapabilities: ["nodes"],
    },
    {
      id: "proxmox.guest-table",
      title: "Virtual machines and containers",
      description: "Live status of every guest across the cluster.",
      defaultSize: { w: 8, h: 5 },
      minSize: { w: 6, h: 4 },
      requiresCapabilities: ["virtual-machines"],
    },
    {
      id: "proxmox.storage-usage",
      title: "Storage pools",
      description: "Capacity and usage of each Proxmox storage.",
      defaultSize: { w: 6, h: 4 },
      minSize: { w: 4, h: 3 },
      requiresCapabilities: ["storage"],
    },
  ],
  navigation: [
    {
      href: "/infrastructure/nodes",
      label: "Nodes",
      icon: "Server",
      group: "infrastructure",
      requiresCapabilities: ["nodes"],
    },
    {
      href: "/infrastructure/virtual-machines",
      label: "Virtual Machines",
      icon: "MonitorPlay",
      group: "infrastructure",
      requiresCapabilities: ["virtual-machines"],
    },
    {
      href: "/infrastructure/containers",
      label: "Containers",
      icon: "Box",
      group: "infrastructure",
      requiresCapabilities: ["containers"],
    },
    {
      href: "/infrastructure/storage",
      label: "Storage",
      icon: "HardDrive",
      group: "infrastructure",
      requiresCapabilities: ["storage"],
    },
  ],
};
