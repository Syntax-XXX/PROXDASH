import "server-only";
import https from "node:https";
import http from "node:http";
import { URL } from "node:url";

/**
 * Minimal Proxmox VE REST client.
 *
 * Implements only the read paths this integration needs, following the official
 * API viewer schema (`https://pve.proxmox.com/pve-docs/api-viewer/`). Every
 * path below was verified against that schema; none are invented.
 *
 * Authentication supports both methods Proxmox offers:
 *   - API token:  `Authorization: PVEAPIToken=USER@REALM!TOKENID=SECRET`
 *   - Ticket:     `POST /access/ticket`, then a `PVEAuthCookie` cookie plus the
 *                 `CSRFPreventionToken` header.
 *
 * Requests are made with `node:https` rather than `fetch` so that TLS
 * verification can be controlled per connection (Proxmox ships a self-signed
 * certificate by default) without weakening verification globally.
 */

export interface ProxmoxCredentials {
  /** `user@realm!tokenid`, or `user@realm` for ticket auth. */
  username?: string;
  /** Token secret. Mutually exclusive with `password`. */
  tokenSecret?: string;
  /** Account password for ticket auth. */
  password?: string;
  /** Explicit API token id, when the user supplies it separately. */
  tokenId?: string;
}

export interface ProxmoxClientOptions {
  host: string;
  port?: number;
  credentials: ProxmoxCredentials;
  /** Skip certificate verification. Opt-in per instance, off by default. */
  insecureTls?: boolean;
  timeoutMs?: number;
}

export class ProxmoxApiError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly url?: string,
  ) {
    super(message);
    this.name = "ProxmoxApiError";
  }
}

interface RawResponse {
  status: number;
  body: string;
  headers: http.IncomingHttpHeaders;
}

const DEFAULT_PORT = 8006;
const DEFAULT_TIMEOUT_MS = 15_000;

export class ProxmoxClient {
  private readonly baseUrl: string;
  private readonly credentials: ProxmoxCredentials;
  private readonly agent: https.Agent;
  private readonly timeoutMs: number;
  /** Ticket session state, populated lazily for password auth. */
  private ticket?: { ticket: string; csrfToken: string; expiresAt: number };

  constructor(private readonly opts: ProxmoxClientOptions) {
    const port = opts.port ?? DEFAULT_PORT;
    const scheme = port === 80 ? "http" : "https";
    // Accept a host that already includes a scheme.
    const hostname = opts.host.replace(/^https?:\/\//, "").replace(/\/+$/, "");
    this.baseUrl = `${scheme}://${hostname}:${port}/api2/json`;
    this.credentials = opts.credentials;
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.agent = new https.Agent({
      keepAlive: true,
      maxSockets: 8,
      rejectUnauthorized: !opts.insecureTls,
    });
  }

  /** `user@realm!tokenid` — the identity used by token authentication. */
  private tokenIdentity(): string | null {
    const { username, tokenId, tokenSecret } = this.credentials;
    if (!username || !tokenSecret) return null;
    if (username.includes("!")) return username;
    if (tokenId) return `${username}!${tokenId}`;
    return null;
  }

  private isTokenAuth(): boolean {
    return this.tokenIdentity() !== null;
  }

  private async authenticate(): Promise<{ cookie?: string; csrf?: string }> {
    if (this.isTokenAuth()) return {};
    if (this.ticket && this.ticket.expiresAt > Date.now()) {
      return {
        cookie: `PVEAuthCookie=${this.ticket.ticket}`,
        csrf: this.ticket.csrfToken,
      };
    }
    const { username, password } = this.credentials;
    if (!username || !password) {
      throw new ProxmoxApiError(
        "No usable credentials: provide an API token, or a username and password.",
      );
    }
    const body = new URLSearchParams({ username, password }).toString();
    const res = await this.rawRequest("POST", "/access/ticket", undefined, {
      "Content-Type": "application/x-www-form-urlencoded",
      "Content-Length": String(Buffer.byteLength(body)),
    }, body);

    const parsed = this.parseEnvelope<{
      ticket?: string;
      CSRFPreventionToken?: string;
    }>(res);

    if (!parsed?.ticket) {
      throw new ProxmoxApiError(
        "Authentication succeeded but no ticket was returned.",
        res.status,
      );
    }
    // Proxmox tickets are valid for two hours; refresh well before that.
    this.ticket = {
      ticket: parsed.ticket,
      csrfToken: parsed.CSRFPreventionToken ?? "",
      expiresAt: Date.now() + 90 * 60 * 1000,
    };
    return {
      cookie: `PVEAuthCookie=${parsed.ticket}`,
      csrf: parsed.CSRFPreventionToken,
    };
  }

  private rawRequest(
    method: string,
    path: string,
    query: Record<string, string | number | undefined> | undefined,
    headers: Record<string, string>,
    body?: string,
  ): Promise<RawResponse> {
    const url = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    const isHttps = url.protocol === "https:";
    const transport = isHttps ? https : http;

    return new Promise<RawResponse>((resolve, reject) => {
      const req = transport.request(
        {
          method,
          hostname: url.hostname,
          port: url.port,
          path: url.pathname + url.search,
          headers,
          agent: isHttps ? this.agent : undefined,
          // Never let a redirect silently forward credentials elsewhere.
          timeout: this.timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
              headers: res.headers,
            }),
          );
        },
      );
      req.on("timeout", () => {
        req.destroy(
          new ProxmoxApiError(
            `Request timed out after ${this.timeoutMs}ms`,
            undefined,
            url.toString(),
          ),
        );
      });
      req.on("error", (err) => {
        if (err instanceof ProxmoxApiError) return reject(err);
        const code = (err as NodeJS.ErrnoException).code;
        const hint =
          code === "ENOTFOUND"
            ? "hostname could not be resolved"
            : code === "ECONNREFUSED"
              ? "connection refused — check host and port"
              : code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
                  code === "SELF_SIGNED_CERT_IN_CHAIN" ||
                  code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE"
                ? "TLS certificate could not be verified — enable 'Allow self-signed certificate' for this connection if the endpoint is trusted"
                : err.message;
        reject(new ProxmoxApiError(hint, undefined, url.toString()));
      });
      if (body) req.write(body);
      req.end();
    });
  }

  /** Unwrap the Proxmox `{ "data": ... }` envelope and surface API errors. */
  private parseEnvelope<T>(res: RawResponse): T {
    let json: unknown;
    try {
      json = JSON.parse(res.body);
    } catch {
      throw new ProxmoxApiError(
        `Unexpected non-JSON response (HTTP ${res.status}). Is this the Proxmox API port?`,
        res.status,
      );
    }
    if (res.status >= 400) {
      const message =
        typeof json === "object" && json && "errors" in json
          ? JSON.stringify((json as { errors: unknown }).errors)
          : typeof json === "object" && json && "message" in json
            ? String((json as { message: unknown }).message)
            : `HTTP ${res.status}`;
      throw new ProxmoxApiError(message, res.status);
    }
    if (
      typeof json === "object" &&
      json !== null &&
      "data" in json
    ) {
      return (json as { data: T }).data;
    }
    return json as T;
  }

  async request<T>(
    method: "GET" | "POST",
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    const auth = await this.authenticate();
    const headers: Record<string, string> = { Accept: "application/json" };
    if (auth.cookie) headers.Cookie = auth.cookie;
    if (auth.csrf && method !== "GET") {
      headers.CSRFPreventionToken = auth.csrf;
    }
    const identity = this.tokenIdentity();
    if (identity && this.credentials.tokenSecret) {
      headers.Authorization = `PVEAPIToken=${identity}=${this.credentials.tokenSecret}`;
    }
    const res = await this.rawRequest(method, path, query, headers);
    return this.parseEnvelope<T>(res);
  }

  get<T>(
    path: string,
    query?: Record<string, string | number | undefined>,
  ): Promise<T> {
    return this.request<T>("GET", path, query);
  }

  /* ---------------------------------------------------------------------- */
  /* Verified read endpoints                                                */
  /* ---------------------------------------------------------------------- */

  getVersion() {
    return this.get<{ version: string; release: string; repoid: string }>(
      "/version",
    );
  }

  getClusterStatus() {
    return this.get<ProxmoxClusterStatusEntry[]>("/cluster/status");
  }

  getClusterResources() {
    return this.get<ProxmoxClusterResource[]>("/cluster/resources");
  }

  getNodeStatus(node: string) {
    return this.get<ProxmoxNodeStatus>(`/nodes/${encodeURIComponent(node)}/status`);
  }

  getNodeStorage(node: string) {
    return this.get<ProxmoxNodeStorage[]>(
      `/nodes/${encodeURIComponent(node)}/storage`,
    );
  }

  getNodeQemu(node: string) {
    return this.get<ProxmoxGuestSummary[]>(
      `/nodes/${encodeURIComponent(node)}/qemu`,
    );
  }

  getNodeLxc(node: string) {
    return this.get<ProxmoxGuestSummary[]>(
      `/nodes/${encodeURIComponent(node)}/lxc`,
    );
  }

  getQemuStatus(node: string, vmid: number) {
    return this.get<ProxmoxGuestStatus>(
      `/nodes/${encodeURIComponent(node)}/qemu/${vmid}/status/current`,
    );
  }

  getLxcStatus(node: string, vmid: number) {
    return this.get<ProxmoxGuestStatus>(
      `/nodes/${encodeURIComponent(node)}/lxc/${vmid}/status/current`,
    );
  }

  /**
   * Node RRD history. Valid `timeframe` values are hour|day|week|month|year|
   * decade and `cf` is AVERAGE|MAX, per the official schema.
   */
  getNodeRrdData(
    node: string,
    timeframe: ProxmoxTimeframe,
    cf: "AVERAGE" | "MAX" = "AVERAGE",
  ) {
    return this.get<ProxmoxRrdPoint[]>(`/nodes/${encodeURIComponent(node)}/rrddata`, {
      timeframe,
      cf,
    });
  }

  getQemuRrdData(
    node: string,
    vmid: number,
    timeframe: ProxmoxTimeframe,
    cf: "AVERAGE" | "MAX" = "AVERAGE",
  ) {
    return this.get<ProxmoxRrdPoint[]>(
      `/nodes/${encodeURIComponent(node)}/qemu/${vmid}/rrddata`,
      { timeframe, cf },
    );
  }

  getLxcRrdData(
    node: string,
    vmid: number,
    timeframe: ProxmoxTimeframe,
    cf: "AVERAGE" | "MAX" = "AVERAGE",
  ) {
    return this.get<ProxmoxRrdPoint[]>(
      `/nodes/${encodeURIComponent(node)}/lxc/${vmid}/rrddata`,
      { timeframe, cf },
    );
  }
}

/* ------------------------------------------------------------------------- */
/* Response types, transcribed from the official API schema                   */
/* ------------------------------------------------------------------------- */

export type ProxmoxTimeframe =
  | "hour"
  | "day"
  | "week"
  | "month"
  | "year"
  | "decade";

export interface ProxmoxClusterStatusEntry {
  id: string;
  type: "cluster" | "node";
  name: string;
  /** Proxmox encodes booleans as integers in JSON, so this is `1` or `0`. */
  online?: boolean | number;
  ip?: string;
  local?: boolean | number;
  level?: string;
  nodes?: number;
  quorate?: boolean | number;
  nodeid?: number;
  version?: number;
}

export interface ProxmoxClusterResource {
  id: string;
  type: "node" | "storage" | "pool" | "qemu" | "lxc" | "openvz" | "sdn" | "network";
  node?: string;
  vmid?: number;
  name?: string;
  status?: string;
  cpu?: number;
  maxcpu?: number;
  mem?: number;
  maxmem?: number;
  memhost?: number;
  disk?: number;
  maxdisk?: number;
  diskread?: number;
  diskwrite?: number;
  netin?: number;
  netout?: number;
  uptime?: number;
  template?: boolean | number;
  hastate?: string;
  lock?: string;
  storage?: string;
  plugintype?: string;
  shared?: boolean | number;
  content?: string;
  pool?: string;
  tags?: string;
  level?: string;
}

export interface ProxmoxNodeStatus {
  cpu: number;
  cpuinfo?: {
    cores?: number;
    cpus?: number;
    model?: string;
    sockets?: number;
  };
  memory?: { used?: number; total?: number; free?: number; available?: number };
  loadavg?: string[];
  uptime?: number;
  pveversion?: string;
  rootfs?: { used?: number; total?: number; free?: number; avail?: number };
  "boot-info"?: { mode?: string; secureboot?: boolean };
  "current-kernel"?: { machine?: string; release?: string; sysname?: string; version?: string };
  /** Present on some builds; not guaranteed by the schema. */
  swap?: { used?: number; total?: number; free?: number };
}

export interface ProxmoxNodeStorage {
  storage: string;
  type: string;
  content?: string;
  active?: boolean | number;
  enabled?: boolean | number;
  avail?: number;
  total?: number;
  used?: number;
  used_fraction?: number;
  shared?: boolean | number;
}

export interface ProxmoxGuestSummary {
  vmid: number;
  name?: string;
  status?: string;
  cpu?: number;
  cpus?: number;
  mem?: number;
  maxmem?: number;
  maxswap?: number;
  disk?: number;
  maxdisk?: number;
  diskread?: number;
  diskwrite?: number;
  netin?: number;
  netout?: number;
  uptime?: number;
  template?: boolean;
  tags?: string;
  lock?: string;
  pid?: number;
  qmpstatus?: string;
}

export interface ProxmoxGuestStatus extends ProxmoxGuestSummary {
  memhost?: number;
  agent?: boolean;
  ha?: Record<string, unknown>;
  serial?: number;
}

export interface ProxmoxRrdPoint {
  time: number;
  [metric: string]: number | null | undefined;
}
