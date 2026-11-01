/**
 * A stand-in Proxmox VE API for local development.
 *
 * It implements the read-only subset of the official API that the Proxmox
 * integration uses, with plausible values that change over time so charts and
 * live updates have something real to render. Useful for working on the
 * dashboard without a cluster to hand.
 *
 *   npx tsx scripts/mock-proxmox.ts
 *
 * Endpoints and response shapes follow the official API viewer:
 * https://pve.proxmox.com/pve-docs/api-viewer/
 */

import https from "node:https";
import fs from "node:fs";

const PORT = Number(process.env.MOCK_PROXMOX_PORT ?? 8006);
const TOKEN_ID = process.env.MOCK_PROXMOX_TOKEN_ID ?? "monitor@pve!demo";
const TOKEN_SECRET = process.env.MOCK_PROXMOX_TOKEN_SECRET ?? "demo-token-secret";
const CERT_DIR = process.env.MOCK_PROXMOX_CERT_DIR ?? "/tmp/e2e-certs";

const now = () => Math.floor(Date.now() / 1000);

/** A gentle wave so values drift instead of stepping between polls. */
function wave(periodSeconds: number, base: number, amplitude: number): number {
  return base + amplitude * Math.sin((Date.now() / 1000 / periodSeconds) * 2 * Math.PI);
}

function nodeStatus() {
  const total = 33_691_893_760;
  const used = Math.round(wave(300, total * 0.42, total * 0.06));
  return {
    cpu: Number(wave(240, 0.22, 0.14).toFixed(4)),
    wait: Number(wave(600, 0.01, 0.008).toFixed(4)),
    loadavg: [
      wave(300, 0.6, 0.35).toFixed(2),
      wave(600, 0.7, 0.3).toFixed(2),
      wave(900, 0.65, 0.25).toFixed(2),
    ],
    memory: { used, total, free: total - used },
    swap: { used: 0, total: 8_589_934_592, free: 8_589_934_592 },
    uptime: Math.floor(process.uptime()) + 2_592_000,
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
}

function rrdSeries() {
  return Array.from({ length: 70 }, (_, i) => {
    const ago = (69 - i) * 300;
    const t = now() - ago;
    return {
      time: t,
      cpu: Number(wave(240, 0.22, 0.14).toFixed(4)),
      memused: Math.round(wave(300, 33_691_893_760 * 0.42, 33_691_893_760 * 0.06)),
      memtotal: 33_691_893_760,
      netin: Math.round(wave(120, 4_200_000, 2_800_000)),
      netout: Math.round(wave(150, 3_100_000, 2_100_000)),
      diskread: Math.round(wave(200, 1_200_000, 900_000)),
      diskwrite: Math.round(wave(180, 800_000, 600_000)),
    };
  });
}

const GUESTS = [
  {
    type: "qemu",
    vmid: 100,
    node: "pve1",
    name: "web-frontend",
    running: true,
    maxcpu: 4,
    maxmem: 4_294_967_296,
    maxdisk: 53_687_091_200,
  },
  {
    type: "qemu",
    vmid: 101,
    node: "pve1",
    name: "db-primary",
    running: false,
    maxcpu: 8,
    maxmem: 8_589_934_592,
    maxdisk: 107_374_182_400,
  },
  {
    type: "qemu",
    vmid: 102,
    node: "pve1",
    name: "build-runner",
    running: true,
    maxcpu: 16,
    maxmem: 17_179_869_184,
    maxdisk: 214_748_364_800,
  },
  {
    type: "lxc",
    vmid: 200,
    node: "pve1",
    name: "redis-cache",
    running: true,
    maxcpu: 2,
    maxmem: 1_073_741_824,
    maxdisk: 8_589_934_592,
  },
  {
    type: "lxc",
    vmid: 201,
    node: "pve1",
    name: "reverse-proxy",
    running: true,
    maxcpu: 2,
    maxmem: 536_870_912,
    maxdisk: 4_294_967_296,
  },
  {
    type: "lxc",
    vmid: 202,
    node: "pve1",
    name: "backup-agent",
    running: false,
    maxcpu: 4,
    maxmem: 2_147_483_648,
    maxdisk: 21_474_836_480,
  },
];

/** Cumulative counters, so the integration's rate calculation has real input. */
const counters = new Map<string, { netin: number; netout: number; read: number; write: number }>();
function counterFor(key: string, running: boolean) {
  const previous = counters.get(key);
  const step = (value: number, rate: number) => (running ? value + rate * 5 : value);
  const base = previous ?? { netin: 0, netout: 0, read: 0, write: 0 };
  const next = {
    netin: Math.round(step(base.netin, 120_000 + Math.random() * 60_000)),
    netout: Math.round(step(base.netout, 90_000 + Math.random() * 40_000)),
    read: Math.round(step(base.read, 30_000 + Math.random() * 20_000)),
    write: Math.round(step(base.write, 20_000 + Math.random() * 15_000)),
  };
  counters.set(key, next);
  return next;
}

function clusterResources() {
  return GUESTS.map((g) => {
    const c = counterFor(`${g.type}:${g.vmid}`, g.running);
    const mem = g.running ? Math.round(g.maxmem * wave(360, 0.45, 0.2)) : 0;
    return {
      id: `${g.type}/${g.vmid}`,
      type: g.type,
      vmid: g.vmid,
      node: g.node,
      name: g.name,
      status: g.running ? "running" : "stopped",
      cpu: g.running ? Number(wave(200 + g.vmid, 0.08, 0.06).toFixed(4)) : 0,
      maxcpu: g.maxcpu,
      mem,
      maxmem: g.maxmem,
      disk: Math.round(g.maxdisk * 0.28),
      maxdisk: g.maxdisk,
      netin: c.netin,
      netout: c.netout,
      diskread: c.read,
      diskwrite: c.write,
      uptime: g.running ? 86_400 * 3 + g.vmid * 60 : 0,
    };
  });
}

function storage() {
  return [
    {
      storage: "local-zfs",
      type: "zfspool",
      content: "images,rootdir",
      active: 1,
      enabled: 1,
      shared: 0,
      total: 1_099_511_627_776,
      used: Math.round(wave(900, 1_099_511_627_776 * 0.38, 1_099_511_627_776 * 0.03)),
      avail: 680_000_000_000,
    },
    {
      storage: "backup-nfs",
      type: "nfs",
      content: "backup",
      active: 1,
      enabled: 1,
      shared: 1,
      total: 2_199_023_255_552,
      used: Math.round(wave(1200, 2_199_023_255_552 * 0.74, 2_199_023_255_552 * 0.02)),
      avail: 550_000_000_000,
    },
  ];
}

function handle(path: string): { status: number; data: unknown } {
  const send = (data: unknown) => ({ status: 200, data });
  const status = nodeStatus();

  if (path === "/version") return send({ version: "8.2.7", release: "8.2", repoid: "mock" });
  if (path === "/cluster/status") {
    return send([
      { type: "cluster", name: "homelab", quorate: 1, nodes: 1, version: 12 },
      // Note the integer booleans: this matches what Proxmox really returns.
      { type: "node", name: "pve1", online: 1, local: 1, nodeid: 1, level: "", ip: "10.0.0.10" },
    ]);
  }
  if (path === "/cluster/resources") return send(clusterResources());
  if (path === "/nodes/pve1/status") return send(status);
  if (path === "/nodes/pve1/storage") return send(storage());
  if (path === "/nodes/pve1/qemu") {
    return send(
      GUESTS.filter((g) => g.type === "qemu").map((g) => {
        const r = clusterResources().find((x) => x.vmid === g.vmid)!;
        return {
          vmid: r.vmid,
          name: r.name,
          status: r.status,
          cpu: r.cpu,
          maxcpu: r.maxcpu,
          mem: r.mem,
          maxmem: r.maxmem,
          uptime: r.uptime,
        };
      }),
    );
  }
  if (path === "/nodes/pve1/lxc") {
    return send(
      GUESTS.filter((g) => g.type === "lxc").map((g) => {
        const r = clusterResources().find((x) => x.vmid === g.vmid)!;
        return {
          vmid: r.vmid,
          name: r.name,
          status: r.status,
          cpu: r.cpu,
          maxcpu: r.maxcpu,
          mem: r.mem,
          maxmem: r.maxmem,
          uptime: r.uptime,
        };
      }),
    );
  }
  if (path === "/nodes/pve1/rrddata") return send(rrdSeries());
  if (/^\/nodes\/pve1\/(qemu|lxc)\/\d+\/rrddata$/.test(path)) return send(rrdSeries());
  if (/^\/nodes\/pve1\/(qemu|lxc)\/\d+\/status\/current$/.test(path)) {
    const [, , , kind, vmid] = path.split("/");
    const type = kind === "qemu" ? "qemu" : "lxc";
    const r = clusterResources().find((x) => x.type === type && x.vmid === Number(vmid));
    return r ? send(r) : { status: 404, data: { errors: "no such guest" } };
  }
  return { status: 404, data: { errors: `unhandled path ${path}` } };
}

const server = https.createServer(
  {
    key: fs.readFileSync(`${CERT_DIR}/key.pem`),
    cert: fs.readFileSync(`${CERT_DIR}/cert.pem`),
  },
  (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.replace(/^\/api2\/json/, "");

    // Token auth only. This mock is read-only, like the integration itself.
    if (req.headers.authorization !== `PVEAPIToken=${TOKEN_ID}=${TOKEN_SECRET}`) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ errors: "authentication failure" }));
      return;
    }

    const { status, data } = handle(path);
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data }));
  },
);

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Mock Proxmox VE API on https://127.0.0.1:${PORT}/api2/json`);
  console.log(`  token id:     ${TOKEN_ID}`);
  console.log(`  token secret: ${TOKEN_SECRET}`);
  console.log("  (self-signed certificate; enable 'Skip TLS verification' when adding it)");
});
