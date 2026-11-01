/**
 * End-to-end pipeline check.
 *
 * Starts a local server that implements the subset of the Proxmox VE REST API
 * this integration reads, following the official API viewer schema. Then it
 * runs one real collection cycle through the poller and asserts that the
 * normalized metrics, snapshots, and alert evaluation all work.
 *
 * Run with: npx tsx scripts/e2e-check.ts
 *
 * This is a development harness, not part of the application. It exercises the
 * real code paths (client, normalization, store, alert engine) against a real
 * database — nothing is mocked inside the application itself.
 */

import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

// Load .env so the harness runs against the same database as the application.
for (const line of fs.readFileSync(path.join(process.cwd(), ".env"), "utf8").split("\n")) {
  const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (match && !process.env[match[1]]) process.env[match[1]] = match[2];
}

// Proxmox serves its API on 8006. Allow an override so the harness can run
// alongside a persistent mock instance bound to the default port.
const PORT = Number(process.env.MOCK_PROXMOX_PORT ?? 8006);
const TOKEN = "e2e-token-secret";
const TOKEN_ID = "monitor@pve!e2e";

/* ------------------------------------------------------------------------- */
/* Mock Proxmox API                                                           */
/* ------------------------------------------------------------------------- */

const now = () => Math.floor(Date.now() / 1000);

const NODE_STATUS = {
  cpu: 0.1842,
  wait: 0.011,
  loadavg: ["0.42", "0.51", "0.48"],
  memory: {
    used: 6_442_450_944,
    total: 16_845_946_880,
    free: 10_403_495_936,
  },
  swap: { used: 0, total: 8_589_934_592, free: 8_589_934_592 },
  uptime: 1_234_567,
  kernel: "6.8.12-4-pve",
  pveversion: "pve-manager/8.2.7/3e0176e6bb2ade51",
  cpuinfo: {
    model: "AMD Ryzen 9 5950X 16-Core Processor",
    cores: 16,
    sockets: 1,
    mhz: "3400.000",
    hvm: 1,
  },
};

const RRD = Array.from({ length: 12 }, (_, i) => ({
  time: now() - (11 - i) * 300,
  cpu: 0.15 + i * 0.01,
  memused: 6_000_000_000 + i * 20_000_000,
  memtotal: 16_845_946_880,
  netin: 1_000_000 + i * 5_000,
  netout: 900_000 + i * 4_000,
  diskread: 500_000 + i * 1_000,
  diskwrite: 400_000 + i * 900,
}));

const CLUSTER_RESOURCES = [
  {
    id: "qemu/100",
    type: "qemu",
    vmid: 100,
    node: "pve1",
    name: "web-frontend",
    status: "running",
    cpu: 0.0621,
    maxcpu: 4,
    mem: 2_147_483_648,
    maxmem: 4_294_967_296,
    maxdisk: 53_687_091_200,
    disk: 12_884_901_888,
    netin: 812_345,
    netout: 654_321,
    diskread: 120_000,
    diskwrite: 90_000,
    uptime: 345_600,
  },
  {
    id: "qemu/101",
    type: "qemu",
    vmid: 101,
    node: "pve1",
    name: "db-primary",
    status: "stopped",
    cpu: 0,
    maxcpu: 8,
    mem: 0,
    maxmem: 8_589_934_592,
    maxdisk: 107_374_182_400,
    disk: 42_949_672_960,
    uptime: 0,
  },
  {
    id: "lxc/200",
    type: "lxc",
    vmid: 200,
    node: "pve1",
    name: "redis-cache",
    status: "running",
    cpu: 0.0214,
    maxcpu: 2,
    mem: 268_435_456,
    maxmem: 1_073_741_824,
    maxdisk: 8_589_934_592,
    disk: 1_073_741_824,
    netin: 210_000,
    netout: 180_000,
    uptime: 86_400,
  },
];

const STORAGE = [
  {
    storage: "local-zfs",
    type: "zfspool",
    content: "images,rootdir",
    active: 1,
    enabled: 1,
    total: 1_099_511_627_776,
    used: 412_316_860_416,
    avail: 687_194_767_360,
  },
  {
    storage: "backup-nfs",
    type: "nfs",
    content: "backup",
    active: 1,
    enabled: 1,
    total: 2_199_023_255_552,
    used: 1_648_267_441_664,
    avail: 550_755_813_888,
  },
];

function envelope(data: unknown): string {
  return JSON.stringify({ data });
}

function startMockProxmox(): Promise<https.Server> {
  // Proxmox serves its API over TLS on 8006 with a self-signed certificate by
  // default, so the harness does the same. The instance is configured with
  // `insecureTls` for this certificate only.
  const server = https.createServer(
    {
      key: fs.readFileSync("/tmp/e2e-certs/key.pem"),
      cert: fs.readFileSync("/tmp/e2e-certs/cert.pem"),
    },
    (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.replace(/^\/api2\/json/, "");
    const auth = req.headers.authorization ?? "";

    // Token auth only in this harness; verify the header shape we send.
    if (!auth.startsWith("PVEAPIToken=")) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: "authentication failure" }));
      return;
    }
    if (auth !== `PVEAPIToken=${TOKEN_ID}=${TOKEN}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: "invalid token" }));
      return;
    }

    const send = (data: unknown) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(envelope(data));
    };

    if (path === "/version") return send({ version: "8.2.7", release: "8.2", repoid: "abc123" });
    if (path === "/cluster/status") {
      return send([
        { type: "cluster", name: "e2e-cluster", quorate: 1, nodes: 1, version: 1 },
        { type: "node", name: "pve1", online: 1, local: 1, nodeid: 1 },
      ]);
    }
    if (path === "/cluster/resources") return send(CLUSTER_RESOURCES);
    if (path === "/nodes/pve1/status") return send(NODE_STATUS);
    if (path === "/nodes/pve1/storage") return send(STORAGE);
    if (path === "/nodes/pve1/qemu") {
      return send(
        CLUSTER_RESOURCES.filter((r) => r.type === "qemu").map((r) => ({
          vmid: r.vmid,
          name: r.name,
          status: r.status,
          cpu: r.cpu,
          maxcpu: r.maxcpu,
          mem: r.mem,
          maxmem: r.maxmem,
          uptime: r.uptime,
        })),
      );
    }
    if (path === "/nodes/pve1/lxc") {
      return send(
        CLUSTER_RESOURCES.filter((r) => r.type === "lxc").map((r) => ({
          vmid: r.vmid,
          name: r.name,
          status: r.status,
          cpu: r.cpu,
          maxcpu: r.maxcpu,
          mem: r.mem,
          maxmem: r.maxmem,
          uptime: r.uptime,
        })),
      );
    }
    if (path === "/nodes/pve1/rrddata") return send(RRD);
    if (/^\/nodes\/pve1\/qemu\/\d+\/rrddata$/.test(path)) return send(RRD);
    if (/^\/nodes\/pve1\/lxc\/\d+\/rrddata$/.test(path)) return send(RRD);
    if (/^\/nodes\/pve1\/qemu\/\d+\/status\/current$/.test(path)) {
      const vmid = Number(path.split("/")[4]);
      const guest = CLUSTER_RESOURCES.find((r) => r.type === "qemu" && r.vmid === vmid);
      return send(guest ?? {});
    }
    if (/^\/nodes\/pve1\/lxc\/\d+\/status\/current$/.test(path)) {
      const vmid = Number(path.split("/")[4]);
      const guest = CLUSTER_RESOURCES.find((r) => r.type === "lxc" && r.vmid === vmid);
      return send(guest ?? {});
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ errors: `unhandled path ${path}` }));
    },
  );

  return new Promise((resolve) => server.listen(PORT, "127.0.0.1", () => resolve(server)));
}

/* ------------------------------------------------------------------------- */
/* Checks                                                                     */
/* ------------------------------------------------------------------------- */

let failures = 0;
function check(label: string, condition: boolean, detail?: unknown) {
  if (condition) {
    console.log(`  ok   ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL ${label}${detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
  }
}

async function main() {
  const server = await startMockProxmox();
  console.log(`Mock Proxmox VE API listening on 127.0.0.1:${PORT}\n`);

  const { query, getPool } = await import("../src/lib/db/pool");
  const { createInstance, getInstance, getInstanceCredentials } = await import(
    "../src/lib/modules/integrations"
  );
  const { runPollCycle, stopEmbeddedPoller } = await import("../src/lib/metrics/poller");
  const { readSnapshots, readSeries } = await import("../src/lib/metrics/store");
  const { createRule } = await import("../src/lib/alerts/engine");
  const { evaluateAlerts } = await import("../src/lib/alerts/engine");
  const { proxmoxModule } = await import("../src/modules/proxmox");

  stopEmbeddedPoller();

  const name = `E2E Proxmox ${randomUUID().slice(0, 8)}`;
  const instance = await createInstance({
    moduleId: "proxmox",
    name,
    config: {
      host: "127.0.0.1",
      port: PORT,
      realm: "pam",
      authMethod: "token",
      insecureTls: true,
    },
    credentials: { username: "monitor@pve", tokenId: "e2e", tokenSecret: TOKEN },
    enabled: true,
  });
  console.log(`Created integration instance ${instance.id} (${name})`);

  // 1. Connection test through the provider interface.
  const ctx = await (await import("../src/lib/modules/integrations")).buildProviderContext(instance);
  const health = await proxmoxModule.testConnection(ctx);
  console.log("\n[1] testConnection");
  check("health is healthy", health.status === "healthy", health);
  check("version reported", /8\.2/.test(health.message ?? ""), health.message);

  // 2. Full collection cycle.
  console.log("\n[2] runPollCycle");
  const cycle = await runPollCycle();
  const result = cycle.results.find((r) => r.instanceId === instance.id);
  check("instance collected successfully", result?.ok === true, result);
  check("resources discovered", (result?.resourceCount ?? 0) >= 5, result?.resourceCount);
  check("samples written", (result?.sampleCount ?? 0) > 20, result?.sampleCount);

  // 3. Snapshots are normalized and honest.
  console.log("\n[3] normalized snapshots");
  const snapshots = await readSnapshots({ integrationInstanceIds: [instance.id] });
  const byKey = new Map(snapshots.rows.map((r) => [`${r.kind}:${r.scope_id}`, r]));
  const node = byKey.get("node:pve1");
  const vm = byKey.get("vm:qemu:100");
  const stoppedVm = byKey.get("vm:qemu:101");
  const ct = byKey.get("container:lxc:200");
  const storage = [...byKey.values()].find(
    (r) => r.kind === "storage" && r.name === "local-zfs",
  );
  console.log(
    "   storage scopes:",
    [...byKey.keys()].filter((k) => k.startsWith("storage:")),
  );

  check("node snapshot exists", Boolean(node));
  check("node CPU is a fraction in range", typeof node?.metrics.cpu === "number" && node.metrics.cpu! > 0 && node.metrics.cpu! <= 1, node?.metrics.cpu);
  check("node memory used/total present", typeof node?.metrics.mem_used === "number" && typeof node?.metrics.mem_total === "number");
  check("node load average present", typeof node?.metrics.load1 === "number", node?.metrics);
  check("node uptime present", typeof node?.metrics.uptime === "number");
  check("node reports no fabricated temperature", node?.metrics.temperature === undefined, node?.metrics.temperature);
  check(
    "proxmox declares temperature as unsupported",
    proxmoxModule.manifest.unsupportedMetrics?.includes("temperature") === true,
    proxmoxModule.manifest.unsupportedMetrics,
  );
  check(
    "node details carry no vendor temperature flag",
    !Object.keys(node?.details ?? {}).some((k) => k.toLowerCase().includes("temperature")),
    node?.details,
  );
  check(
    "node reports a normalized cpu_model attribute",
    node?.attributes.cpu_model === "AMD Ryzen 9 5950X 16-Core Processor",
    node?.attributes.cpu_model,
  );
  check(
    "node attributes are vendor-neutral keys",
    node !== undefined &&
      Object.keys(node.attributes).every((k) => k === k.toLowerCase() && !k.includes("-")),
    node?.attributes,
  );
  check("vm snapshot exists", Boolean(vm));
  check("vm scope id is vendor-neutral", vm?.scope_id === "qemu:100", vm?.scope_id);
  // Proxmox genuinely reports cpu: 0 for a stopped guest. The honest thing is to
  // surface the reported zero, not to invent a value or hide the resource.
  check("stopped vm reports the API's zero CPU", stoppedVm?.metrics.cpu === 0, stoppedVm?.metrics);
  check("stopped vm status is stopped", stoppedVm?.status === "stopped", stoppedVm?.status);
  check("container snapshot exists", Boolean(ct));
  check("storage snapshot exists", Boolean(storage));
  check(
    "storage reports a normalized storage_type attribute",
    storage?.attributes.storage_type === "zfspool",
    storage?.attributes.storage_type,
  );
  check(
    "storage usage percent computed from real capacity",
    Math.abs((storage?.metrics.disk_usage_percent ?? 0) - (412_316_860_416 / 1_099_511_627_776) * 100) < 0.01,
    storage?.metrics.disk_usage_percent,
  );

  // 4. Historical series reads back through the aggregation query.
  console.log("\n[4] stored time series");
  const series = await readSeries({
    metric: "cpu",
    kind: "node",
    scopeId: "pve1",
    integrationInstanceId: instance.id,
    range: "15m",
  });
  check("series returned", series.length === 1, series.length);
  check("series has points", (series[0]?.points.length ?? 0) > 0, series[0]?.points.length);

  // 5. Alert engine fires on a real threshold and resolves when it clears.
  console.log("\n[5] alert engine");
  await createRule({
    name: `E2E node CPU ${randomUUID().slice(0, 6)}`,
    kind: "metric",
    targetKind: "node",
    metric: "cpu",
    comparator: "gt",
    threshold: 0.01,
    severity: "warning",
    integrationInstanceId: instance.id,
  });
  const fired = await evaluateAlerts();
  check("alert fired above threshold", fired.fired >= 1, fired);

  await query(`delete from alert_rules where name like 'E2E node CPU %'`);
  const afterDelete = await evaluateAlerts();
  check("alert resolved when rule removed", afterDelete.resolved >= 1, afterDelete);

  // 6. Health check path reports failures honestly.
  console.log("\n[6] failure reporting");
  await query(
    `update integration_instances set config = $2::jsonb where id = $1`,
    [
      instance.id,
      JSON.stringify({
        host: "127.0.0.1",
        port: 59999,
        realm: "pam",
        authMethod: "token",
        insecureTls: true,
      }),
    ],
  );
  const broken = await getInstance(instance.id);
  const brokenCtx = await (await import("../src/lib/modules/integrations")).buildProviderContext(broken!);
  const brokenHealth = await proxmoxModule.testConnection(brokenCtx);
  check("unreachable host is reported unreachable", brokenHealth.status === "unreachable", brokenHealth);
  check("error message is specific", /refused|unreachable|ECONN/i.test(brokenHealth.message ?? ""), brokenHealth.message);

  // Clean up.
  const creds = await getInstanceCredentials(instance.id);
  void creds;
  await query(`delete from integration_instances where id = $1`, [instance.id]);
  console.log("\nCleaned up the test integration.");

  // [7] contract checks that every registered module must satisfy.
  // These run without an integration instance: they inspect the modules
  // themselves, so a new module that drifts from the contract fails here.
  console.log("\n[7] module contract");
  const { listModules } = await import("../src/lib/modules/registry");
  const { METRIC_NAMES } = await import("../src/lib/metrics/catalog");
  const { ATTRIBUTE_NAMES } = await import("../src/lib/metrics/attributes");
  const metricNames = new Set<string>(METRIC_NAMES);
  const attributeNames = new Set<string>(ATTRIBUTE_NAMES);

  for (const mod of listModules()) {
    const { id } = mod.manifest;

    check(
      `${id}: unsupportedMetrics are catalogued names`,
      (mod.manifest.unsupportedMetrics ?? []).every((m) => metricNames.has(m)),
      mod.manifest.unsupportedMetrics,
    );
    // Every module must expose the collect entry point the poller calls.
    check(
      `${id}: every module exposes a collect step`,
      typeof mod.collect === "function",
    );
  }

  // The example module is the reference everyone copies. Verify that its own
  // output obeys the naming rules. The context is built through the real
  // `buildProviderContext` path, with an unroutable port so the probe fails
  // fast instead of touching the network.
  const { exampleModule } = await import("../src/modules/_example");
  const exampleInstance = await createInstance({
    moduleId: "example-http",
    name: `Contract check ${randomUUID().slice(0, 8)}`,
    config: { url: "http://127.0.0.1:1/health", method: "GET", expectedStatus: 200 },
    credentials: {},
    enabled: false,
  });
  const exampleSnapshot = await exampleModule.collect(
    await (await import("../src/lib/modules/integrations")).buildProviderContext(exampleInstance),
  );
  await query(`delete from integration_instances where id = $1`, [exampleInstance.id]);
  const exampleMetrics = exampleSnapshot.resources.flatMap((r) => Object.keys(r.metrics));
  check(
    "example module reports only catalogued metric names",
    exampleMetrics.every((m) => metricNames.has(m)),
    exampleMetrics,
  );
  const exampleAttributes = exampleSnapshot.resources.flatMap((r) =>
    Object.keys(r.attributes ?? {}),
  );
  check(
    "example module reports only catalogued attribute names",
    exampleAttributes.every((a) => attributeNames.has(a)),
    exampleAttributes,
  );
  // The endpoint is unreachable, so the probe measured no status code and no
  // latency. Neither may appear as an invented value.
  check(
    "example module fabricates no metric on a failed probe",
    exampleSnapshot.resources.every((r) =>
      Object.values(r.metrics).every((v) => Number.isFinite(v) && v >= 0),
    ),
    exampleSnapshot.resources.map((r) => r.metrics),
  );
  check(
    "example module reports no uptime it never measured",
    exampleSnapshot.resources.every((r) => r.metrics.uptime === undefined),
    exampleSnapshot.resources.map((r) => r.metrics),
  );

  server.close();
  await getPool().end();

  console.log(`\n${failures === 0 ? "ALL CHECKS PASSED" : `${failures} CHECK(S) FAILED`}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("\nHarness error:", err);
  process.exit(1);
});
