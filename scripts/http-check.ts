/**
 * HTTP check against the production build.
 *
 * Starts `next start` on a free port with the database from the environment and
 * checks what only a running server can show: sign-in, sessions, roles on every
 * route, security headers, and shutdown. Needs `npm run build` and a migrated,
 * disposable database; it creates its own accounts and removes them again.
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { Client } from "pg";
import { hashPassword, type Role } from "../src/lib/auth/password";

if (fs.existsSync(".env")) {
  for (const line of fs.readFileSync(".env", "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) process.env[match[1]] ??= match[2];
  }
}

const PASSWORD = "http-check-password";
const run = randomUUID().slice(0, 8);
const mail = (role: string) => `${role}-${run}@example.com`;

async function freePort(): Promise<number> {
  const probe = net.createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

let base = "";
let nextIp = 1;

/** Each caller gets its own client address through the trusted loopback proxy. */
async function call(
  method: string,
  url: string,
  options: { cookie?: string; body?: unknown; headers?: Record<string, string>; ip?: string } = {},
) {
  return fetch(base + url, {
    method,
    redirect: "manual",
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.body === undefined ? {} : { "content-type": "application/json" }),
      "x-forwarded-for": options.ip ?? "203.0.113.250",
      ...options.headers,
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

async function login(email: string, password = PASSWORD): Promise<string> {
  const res = await call("POST", "/api/auth/login", {
    body: { email, password },
    ip: `198.51.100.${nextIp++}`,
  });
  assert.equal(res.status, 200, `sign-in as ${email}: ${await res.text()}`);
  return res.headers.getSetCookie()[0].split(";")[0];
}

const checks: Array<[string, () => Promise<void>]> = [];
const check = (name: string, fn: () => Promise<void>) => checks.push([name, fn]);

async function main() {
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  const ids = {} as Record<Role, string>;
  for (const role of ["admin", "operator", "viewer"] as const) {
    const { rows } = await db.query(
      `insert into users (email, name, password_hash, role) values ($1, $2, $3, $4) returning id`,
      [mail(role), role, await hashPassword(PASSWORD), role],
    );
    ids[role] = rows[0].id;
  }

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const server = spawn(
    process.execPath,
    [path.resolve("node_modules/next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", String(port), "--keepAliveTimeout", "70000"],
    {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        NODE_ENV: "production",
        ENABLE_EMBEDDED_POLLER: "0",
        APP_URL: base,
        TRUSTED_PROXIES: "127.0.0.1",
      },
    },
  );
  let log = "";
  server.stdout.on("data", (chunk) => (log += chunk));
  server.stderr.on("data", (chunk) => (log += chunk));
  const exited = new Promise<number | null>((resolve) => server.once("exit", resolve));

  const cookies = {} as Record<Role, string>;
  let failures = 0;
  try {
    for (let i = 0; !log.includes("Ready in"); i += 1) {
      assert.ok(i < 100 && server.exitCode === null, `server did not start:\n${log}`);
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    // Answers only once the instrumentation hook has finished.
    await call("GET", "/api/health");
    for (const role of ["admin", "operator", "viewer"] as const) {
      cookies[role] = await login(mail(role));
    }
    defineChecks(db, ids, cookies);
    for (const [name, fn] of checks) {
      try {
        await fn();
        console.log(`  ok   ${name}`);
      } catch (err) {
        failures += 1;
        console.log(`  FAIL ${name}\n       ${err instanceof Error ? `${err.message} ${err.cause ?? ""}` : err}`);
      }
    }

    // An open event stream must not keep the process alive.
    const stream = await call("GET", "/api/stream", { cookie: await login(mail("admin")) });
    const started = Date.now();
    server.kill("SIGTERM");
    await stream.text().catch(() => undefined);
    await exited;
    const seconds = (Date.now() - started) / 1000;
    if (seconds > 5) failures += 1;
    console.log(`  ${seconds > 5 ? "FAIL" : "ok  "} stops within 5 s despite an open stream (${seconds.toFixed(1)} s)`);
  } finally {
    server.kill("SIGKILL");
    await db.query(`delete from users where email like $1`, [`%-${run}@example.com`]);
    await db.query(`delete from audit_log where actor_email like $1`, [`%-${run}@example.com`]);
    await db.end();
  }
  if (failures > 0) console.log(`\nServer log:\n${log.slice(-4000)}`);
  console.log(failures === 0 ? "\nALL CHECKS PASSED" : `\n${failures} CHECK(S) FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

const MISSING = "00000000-0000-4000-8000-000000000000";

/** Lowest role that may use a route. `any` means every signed-in account. */
const ROUTES: Array<[method: string, path: string, minimum: Role | "any"]> = [
  ["GET", "/api/alerts", "viewer"],
  ["GET", "/api/alerts/rules", "viewer"],
  ["POST", "/api/alerts/rules", "operator"],
  ["PATCH", `/api/alerts/rules/${MISSING}`, "operator"],
  ["DELETE", `/api/alerts/rules/${MISSING}`, "operator"],
  ["GET", "/api/dashboards", "viewer"],
  ["POST", "/api/dashboards", "operator"],
  ["PATCH", "/api/dashboards", "operator"],
  ["PATCH", `/api/dashboards/${MISSING}`, "operator"],
  ["DELETE", `/api/dashboards/${MISSING}`, "operator"],
  ["GET", "/api/events", "viewer"],
  ["GET", "/api/integrations", "viewer"],
  ["POST", "/api/integrations", "operator"],
  ["POST", "/api/integrations/test", "operator"],
  ["GET", `/api/integrations/${MISSING}`, "viewer"],
  ["PATCH", `/api/integrations/${MISSING}`, "operator"],
  ["DELETE", `/api/integrations/${MISSING}`, "operator"],
  ["POST", `/api/integrations/${MISSING}/test`, "operator"],
  ["GET", "/api/metrics/series?metric=cpu", "viewer"],
  ["GET", "/api/modules", "viewer"],
  ["PATCH", "/api/modules/unknown", "operator"],
  ["GET", "/api/notifications", "viewer"],
  ["POST", "/api/notifications", "operator"],
  ["PATCH", `/api/notifications/${MISSING}`, "operator"],
  ["DELETE", `/api/notifications/${MISSING}`, "operator"],
  ["POST", `/api/notifications/${MISSING}/test`, "operator"],
  ["GET", "/api/resources", "viewer"],
  ["GET", "/api/search?q=ab", "viewer"],
  ["GET", "/api/settings", "viewer"],
  ["PATCH", "/api/settings", "operator"],
  ["GET", "/api/status", "viewer"],
  ["GET", "/api/users", "admin"],
  ["POST", "/api/users", "admin"],
  ["PATCH", `/api/users/${MISSING}`, "admin"],
  ["POST", "/api/account/password", "any"],
];
/** Checked separately, or public on purpose. */
const OTHER_ROUTES = ["GET /api/health", "POST /api/settings", "GET /api/stream", "GET /api/auth/login", "POST /api/auth/login", "POST /api/auth/logout"];

function defineChecks(db: Client, ids: Record<Role, string>, cookies: Record<Role, string>) {
  check("the role table covers every route handler", async () => {
    const known = new Set([
      ...OTHER_ROUTES,
      ...ROUTES.map(([method, url]) => `${method} ${url.replace(/\?.*/, "")}`),
    ]);
    const root = path.resolve("src/app/api");
    for (const entry of fs.readdirSync(root, { recursive: true }) as string[]) {
      if (!entry.endsWith("route.ts")) continue;
      const source = fs.readFileSync(path.join(root, entry), "utf8");
      const url = `/api/${path.dirname(entry)}`.replace(
        "[id]",
        entry.startsWith("modules") ? "unknown" : MISSING,
      );
      for (const [, method] of source.matchAll(/export (?:const|async function) ([A-Z]+)\b/g)) {
        assert.ok(known.has(`${method} ${url}`), `${method} ${url} is not listed`);
      }
    }
  });

  check("every route answers 401 without a session", async () => {
    for (const [method, url] of ROUTES) {
      const res = await call(method, url, method === "GET" ? {} : { body: {} });
      assert.equal(res.status, 401, `${method} ${url} answered ${res.status}`);
    }
    assert.equal((await call("GET", "/api/stream")).status, 401);
    assert.equal((await call("POST", "/api/settings")).status, 401);
  });

  check("every route enforces its role and never answers 500", async () => {
    const rank = { viewer: 0, operator: 1, admin: 2 };
    for (const [method, url, minimum] of ROUTES) {
      for (const role of ["viewer", "operator", "admin"] as const) {
        const res = await call(method, url, {
          cookie: cookies[role],
          ...(method === "GET" ? {} : { body: {} }),
        });
        const allowed = minimum === "any" || rank[role] >= rank[minimum];
        assert.equal(res.status === 403, !allowed, `${role} ${method} ${url} answered ${res.status}`);
        assert.notEqual(res.status, 500, `${role} ${method} ${url} answered 500`);
      }
    }
  });

  check("odd query values are not server errors", async () => {
    for (const url of [
      "/api/resources?limit=-5&offset=-1",
      "/api/events?offset=1e99&sinceHours=99999999999999",
      "/api/events?q=%00",
      "/api/integrations/not-a-uuid",
      `/api/metrics/series?metric=cpu&scope=x&instance=${MISSING}`,
    ]) {
      const res = await call("GET", url, { cookie: cookies.viewer });
      assert.ok(res.status < 500, `${url} answered ${res.status}`);
    }
  });

  check("pages send a policy whose nonce is on every script, and need a session", async () => {
    const res = await call("GET", "/login");
    const policy = res.headers.get("content-security-policy") ?? "";
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    assert.ok(nonce, policy);
    const scripts = [...(await res.text()).matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
    assert.ok(scripts.length > 0);
    for (const tag of scripts) assert.ok(tag.includes(`nonce="${nonce}"`), tag);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");

    for (const page of ["/", "/status", "/alerts", "/events", "/metrics", "/integrations", "/settings", `/integrations/${MISSING}`]) {
      const anonymous = await call("GET", page);
      assert.equal(anonymous.headers.get("location"), "/login", page);
    }
    for (const page of ["/integrations/not-a-uuid", `/integrations/${MISSING}`]) {
      assert.equal((await call("GET", page, { cookie: cookies.viewer })).status, 404, page);
    }
  });

  check("the health check is public and API answers are not cached", async () => {
    const res = await call("GET", "/api/health");
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok", database: "ok", poller: "disabled" });
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
  });

  check("cross-origin and oversized requests are refused", async () => {
    const headers = { origin: "https://evil.example" };
    const body = { email: mail("viewer"), password: PASSWORD };
    assert.equal((await call("POST", "/api/auth/login", { body, headers })).status, 403);
    assert.equal(
      (await call("PATCH", "/api/settings", { body: {}, headers, cookie: cookies.admin })).status,
      403,
    );
    const huge = { email: "a@example.com", password: "x".repeat(600 * 1024) };
    assert.equal((await call("POST", "/api/auth/login", { body: huge })).status, 413);
  });

  check("the audit log records the client address, not the proxy", async () => {
    const { rows } = await db.query(
      `select ip_address from audit_log where actor_email = $1 and action = 'auth.login.succeeded'`,
      [mail("admin")],
    );
    assert.match(rows[0].ip_address, /^198\.51\.100\.\d+$/);
  });

  check("guessing is slowed per address while the account stays usable", async () => {
    const guess = () =>
      call("POST", "/api/auth/login", {
        ip: "203.0.113.66",
        body: { email: mail("admin"), password: "wrong-password" },
      }).then((res) => res.status);
    for (let i = 0; i < 5; i += 1) assert.equal(await guess(), 401);
    const slow = Date.now();
    assert.equal(await guess(), 401);
    assert.ok(Date.now() - slow > 800, "the sixth guess was not delayed");
    const burst = await Promise.all(Array.from({ length: 12 }, guess));
    assert.ok(burst.includes(429), `burst answered ${burst}`);
    // Same account, other address: no lock and no delay beyond the global one.
    const started = Date.now();
    await login(mail("admin"));
    assert.ok(Date.now() - started < 5000);
  });

  check("signing in again replaces the old token of that browser", async () => {
    const first = await login(mail("viewer"));
    const res = await call("POST", "/api/auth/login", {
      cookie: first,
      ip: "198.51.100.200",
      body: { email: mail("viewer"), password: PASSWORD },
    });
    assert.equal(res.status, 200);
    assert.equal((await call("GET", "/api/status", { cookie: first })).status, 401);
  });

  check("a role change ends the sessions of that account", async () => {
    const session = await login(mail("operator"));
    const change = (role: string) =>
      call("PATCH", `/api/users/${ids.operator}`, { cookie: cookies.admin, body: { role } });
    assert.equal((await change("viewer")).status, 200);
    assert.equal((await call("GET", "/api/status", { cookie: session })).status, 401);
    assert.equal((await change("operator")).status, 200);
    cookies.operator = await login(mail("operator"));
  });

  check("changing the own password ends all other sessions", async () => {
    const [mine, other] = [await login(mail("viewer")), await login(mail("viewer"))];
    const change = (currentPassword: string) =>
      call("POST", "/api/account/password", {
        cookie: mine,
        body: { currentPassword, newPassword: "another-password" },
      });
    assert.equal((await change("wrong-password")).status, 422);
    const res = await change(PASSWORD);
    assert.equal(res.status, 200);
    const fresh = res.headers.getSetCookie()[0].split(";")[0];
    for (const old of [mine, other]) {
      assert.equal((await call("GET", "/api/status", { cookie: old })).status, 401);
    }
    assert.equal((await call("GET", "/api/status", { cookie: fresh })).status, 200);
    cookies.viewer = fresh;
  });

  check("a deactivated account is signed out and cannot sign in", async () => {
    const set = (isActive: boolean) =>
      call("PATCH", `/api/users/${ids.operator}`, { cookie: cookies.admin, body: { isActive } });
    assert.equal((await set(false)).status, 200);
    assert.equal((await call("GET", "/api/status", { cookie: cookies.operator })).status, 401);
    const res = await call("POST", "/api/auth/login", {
      ip: "198.51.100.201",
      body: { email: mail("operator"), password: PASSWORD },
    });
    assert.equal(res.status, 401);
    assert.equal((await set(true)).status, 200);
    cookies.operator = await login(mail("operator"));
  });

  check("an administrator cannot demote or deactivate themselves", async () => {
    for (const body of [{ role: "viewer" }, { isActive: false }]) {
      const res = await call("PATCH", `/api/users/${ids.admin}`, { cookie: cookies.admin, body });
      assert.equal(res.status, 422);
    }
  });

  check("a new address needs the integration secret again", async () => {
    const as = { cookie: cookies.operator };
    const config = { host: "127.0.0.1:2", port: 8006, authMethod: "token" };
    const created = await call("POST", "/api/integrations", {
      ...as,
      body: {
        moduleId: "proxmox",
        name: `http-check ${run}`,
        config,
        credentials: { username: "monitor@pve", tokenId: "t", tokenSecret: "top-secret-value" },
        enabled: false,
      },
    });
    const text = await created.text();
    assert.equal(created.status, 201, text);
    assert.ok(!text.includes("top-secret-value"));
    const { instance } = JSON.parse(text);
    assert.deepEqual([instance.config.host, instance.config.port], ["127.0.0.1", 2]);
    const url = `/api/integrations/${instance.id}`;
    const secret = async () =>
      (await db.query(`select credentials_encrypted from integration_instances where id = $1`, [instance.id]))
        .rows[0].credentials_encrypted;
    try {
      const before = await secret();
      const evil = { ...instance.config, host: "evil.example" };
      for (const target of [url, `${url}/test`]) {
        const res = await call(target === url ? "PATCH" : "POST", target, { ...as, body: { config: evil } });
        assert.equal(res.status, 422, target);
        assert.ok((await res.json()).fieldErrors.tokenSecret, target);
      }
      const unchanged = await call("PATCH", url, { ...as, body: { name: "x", config: instance.config } });
      assert.equal(unchanged.status, 200);
      assert.equal(await secret(), before);
      const withSecret = await call("PATCH", url, {
        ...as,
        body: { config: evil, credentials: { tokenSecret: "other" } },
      });
      assert.equal(withSecret.status, 200);
    } finally {
      await call("DELETE", url, as);
    }
  });

  check("a new address needs the notification secret again; viewers see no address", async () => {
    const as = { cookie: cookies.operator };
    const bad = await call("POST", "/api/notifications", {
      ...as,
      body: { name: "x", type: "discord", credentials: { webhookUrl: "discord.com/api/webhooks/secret" } },
    });
    assert.equal(bad.status, 422);
    const created = await call("POST", "/api/notifications", {
      ...as,
      body: {
        name: `http-check ${run}`,
        type: "webhook",
        config: { url: "http://127.0.0.1:2/hidden-path" },
        credentials: { bearerToken: "top-secret-value" },
        enabled: false,
      },
    });
    assert.equal(created.status, 201);
    const { channel } = await created.json();
    const url = `/api/notifications/${channel.id}`;
    try {
      const patch = (body: unknown) => call("PATCH", url, { ...as, body }).then((r) => r.status);
      assert.equal(await patch({ config: { url: "https://evil.example/" } }), 422);
      assert.equal(await patch({ name: "renamed", enabled: false }), 200);
      const seen = (role: Role) =>
        call("GET", "/api/notifications", { cookie: cookies[role] }).then((r) => r.text());
      assert.ok(!(await seen("viewer")).includes("hidden-path"));
      const editor = await seen("operator");
      assert.ok(editor.includes("hidden-path") && !editor.includes("top-secret-value"));
      assert.equal(
        await patch({ config: { url: "https://example.com/" }, credentials: { bearerToken: "n" } }),
        200,
      );
    } finally {
      await call("DELETE", url, as);
    }
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
