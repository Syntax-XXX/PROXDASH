/**
 * Collection, alerts, and maintenance against a real database and a local
 * stand-in for the Proxmox API. Needs DATABASE_URL to name a migrated,
 * disposable database.
 */
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, test } from "node:test";
import { loadDevCert } from "../../scripts/dev-cert";
import { evaluateAlerts, createRule } from "../../src/lib/alerts/engine";
import { createChannel, dispatchNotifications } from "../../src/lib/alerts/notifications";
import { rotateStoredSecrets } from "../../src/lib/crypto/rotate";
import { getPool, query } from "../../src/lib/db/pool";
import { recordEvents } from "../../src/lib/events/service";
import { runPollCycle } from "../../src/lib/metrics/poller";
import { pruneOlderThan, readSnapshots } from "../../src/lib/metrics/store";
import {
  buildProviderContext,
  createInstance,
  getInstance,
  syncModuleRegistry,
  updateInstance,
} from "../../src/lib/modules/integrations";

process.env.APP_ENCRYPTION_KEY = "a".repeat(64);

const api = { hang: false, resourcesFail: false, statusForbidden: false, requests: 0 };
let server: https.Server;
let port = 0;
const created: string[] = [];

function answer(path: string): [number, unknown] {
  if (path === "/cluster/status") return [200, [{ type: "node", name: "pve1", online: 1 }]];
  if (path === "/cluster/resources") {
    if (api.resourcesFail) return [500, null];
    return [200, [{ type: "qemu", vmid: 100, node: "pve1", name: "web", status: "running", cpu: 0.95 }]];
  }
  if (path === "/nodes/pve1/status") return api.statusForbidden ? [403, null] : [200, { cpu: 0.1 }];
  if (path === "/nodes/pve1/storage") return [200, [{ storage: "local", type: "dir", total: 10, used: 5 }]];
  return [200, []];
}

async function instance(name: string, hang = false) {
  const row = await createInstance({
    moduleId: "proxmox",
    name,
    // The path cannot carry a marker, so the user name tells the server to hang.
    config: { host: `127.0.0.1:${port}`, port: 8006, insecureTls: true },
    credentials: { username: hang ? "hang@pve" : "ok@pve", tokenId: "t", tokenSecret: "s" },
  });
  created.push(row.id);
  return row;
}
const kinds = async (id: string) =>
  (await readSnapshots({ integrationInstanceIds: [id] })).rows.map((r) => r.kind).sort();

before(async () => {
  await query(`delete from integration_instances`);
  await query(`delete from notification_channels`);
  await query(`delete from alert_rules`);
  await syncModuleRegistry();
  server = https.createServer(loadDevCert(), (req, res) => {
    if (String(req.headers.authorization).includes("hang@pve")) {
      api.requests += 1;
      return; // Accept the request and never answer.
    }
    const [status, data] = answer((req.url ?? "").replace(/^\/api2\/json|\?.*$/g, ""));
    res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ data }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});

after(async () => {
  await query(`delete from integration_instances where id = any($1)`, [created]);
  await query(`delete from notification_channels`);
  await query(`delete from alert_rules`);
  server.closeAllConnections();
  server.close();
  await getPool().end();
});

test("a hanging integration delays the others by at most the grace time", async () => {
  const hanging = await instance("hanging", true);
  const good = await instance("good");
  const started = Date.now();
  const first = await runPollCycle();
  assert.ok(Date.now() - started < 12_000);
  assert.equal(first.results.find((r) => r.instanceId === hanging.id)?.pending, true);
  assert.equal(first.results.find((r) => r.instanceId === good.id)?.ok, true);

  // The second cycle joins the running collection instead of starting another.
  const second = await runPollCycle();
  assert.equal(api.requests, 1);
  assert.equal(second.results.find((r) => r.instanceId === good.id)?.ok, true);
  const failed = second.results.find((r) => r.instanceId === hanging.id);
  assert.match(failed?.error ?? "", /no complete answer/);
  assert.equal((await getInstance(hanging.id))?.health_status, "unreachable");
  await query(`delete from integration_instances where id = $1`, [hanging.id]);
});

test("a partial answer keeps resources and does not resolve their alerts", async () => {
  const row = await instance("partial");
  const rule = await createRule({
    name: "vm cpu",
    kind: "metric",
    targetKind: "vm",
    metric: "cpu",
    threshold: 0.9,
    integrationInstanceId: row.id,
  });
  assert.equal((await runPollCycle()).alertsFired, 1);
  api.resourcesFail = true;
  const cycle = await runPollCycle();
  assert.equal(cycle.alertsResolved, 0);
  assert.deepEqual(await kinds(row.id), ["node", "storage", "vm"]);
  assert.equal((await getInstance(row.id))?.health_status, "degraded");
  api.resourcesFail = false;
  await runPollCycle();
  assert.equal((await getInstance(row.id))?.health_status, "healthy");

  // A switched-off module must not keep alerts alive on data that never changes.
  await query(`update modules set enabled = false where module_id = 'proxmox'`);
  try {
    assert.equal((await evaluateAlerts()).resolved, 1);
  } finally {
    await query(`update modules set enabled = true where module_id = 'proxmox'`);
    await query(`delete from alert_rules where id = $1`, [rule.id]);
  }
});

test("a node that refuses its status for lack of permission is not offline", async () => {
  const row = await instance("forbidden");
  api.statusForbidden = true;
  await runPollCycle();
  api.statusForbidden = false;
  const { rows } = await readSnapshots({ integrationInstanceIds: [row.id], kinds: ["node"] });
  assert.equal(rows[0].status, "online");
});

test("the same event of two integrations is recorded for both", async () => {
  const [a, b] = [await instance("a"), await instance("b")];
  const event = {
    severity: "warning" as const,
    category: "integration" as const,
    title: "t",
    fingerprint: "same",
  };
  assert.equal(await recordEvents(a.id, [event]), 1);
  assert.equal(await recordEvents(a.id, [event]), 0);
  assert.equal(await recordEvents(b.id, [event]), 1);
});

test("a failed delivery is retried and one broken channel does not stop the rest", async () => {
  let calls = 0;
  const target = http.createServer((_req, res) => {
    calls += 1;
    res.writeHead(calls < 2 ? 503 : 200).end();
  });
  await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(target.address() as AddressInfo).port}/`;
  const flaky = await createChannel({ name: "flaky", type: "webhook", config: { url }, credentials: {} });
  const dead = await createChannel({
    name: "dead",
    type: "webhook",
    config: { url: "http://127.0.0.1:1/token-in-path" },
    credentials: {},
  });
  const results = await dispatchNotifications(
    { title: "t", message: "m", severity: "error", status: "firing", timestamp: new Date() },
    [10, 10],
  );
  target.close();
  assert.equal(results.find((r) => r.channelId === flaky.id)?.ok, true);
  assert.equal(calls, 2);
  const error = results.find((r) => r.channelId === dead.id)?.error ?? "";
  assert.ok(error.length > 0 && !error.includes("token-in-path"), error);
});

test("changing the key keeps credentials, a wrong key does not destroy them", async () => {
  const row = await instance("rotation");
  const stored = async () =>
    (await query<{ c: string }>(`select credentials_encrypted as c from integration_instances where id = $1`, [row.id]))[0].c;
  const original = await stored();

  process.env.APP_ENCRYPTION_KEY = "b".repeat(64);
  await updateInstance(row.id, { name: "renamed", enabled: false });
  assert.equal(await stored(), original);
  await assert.rejects(buildProviderContext(row), /could not be decrypted/);

  process.env.APP_ENCRYPTION_KEY_PREVIOUS = "a".repeat(64);
  const { rotated, unreadable } = await rotateStoredSecrets();
  assert.ok(rotated >= 1);
  assert.equal(unreadable, 0);
  delete process.env.APP_ENCRYPTION_KEY_PREVIOUS;
  assert.equal((await buildProviderContext(row)).credentials.tokenSecret, "s");
  assert.equal((await rotateStoredSecrets()).rotated, 0);
});

test("retention deletes old samples in batches and keeps new ones", async () => {
  const row = await instance("retention");
  await query(
    `insert into metric_samples (integration_instance_id, kind, scope_id, metric, value, recorded_at)
     select $1::uuid, 'node', 'n', 'cpu', 0, now() - interval '40 days' from generate_series(1, 25000)
     union all select $1::uuid, 'node', 'n', 'cpu', 0, now()`,
    [row.id],
  );
  assert.ok((await pruneOlderThan("metric_samples", 30)) >= 25_000);
  const [{ n }] = await query<{ n: number }>(
    `select count(*)::int as n from metric_samples where integration_instance_id = $1`,
    [row.id],
  );
  assert.equal(n, 1);
});
