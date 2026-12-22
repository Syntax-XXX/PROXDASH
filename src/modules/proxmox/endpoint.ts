import net from "node:net";

/**
 * Reads the host field of the connection form.
 *
 * People paste what they see in the browser: `https://pve.example.com:8006/`,
 * `192.0.2.10:8006`, `[2001:db8::1]:8006`. A port in the host field is moved to
 * the port; anything that is not a plain address is refused with the reason.
 */

export const DEFAULT_PORT = 8006;

export type Endpoint =
  | { ok: true; host: string; port: number }
  | { ok: false; field: "host" | "port"; error: string };

const LABEL = "[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?";
const HOSTNAME = new RegExp(`^${LABEL}(?:\\.${LABEL})*\\.?$`);

const fail = (field: "host" | "port", error: string): Endpoint => ({ ok: false, field, error });
const isPort = (n: number) => Number.isInteger(n) && n >= 1 && n <= 65535;

export function parseEndpoint(rawHost: unknown, rawPort: unknown): Endpoint {
  const portGiven = rawPort !== undefined && rawPort !== null && rawPort !== "";
  const formPort = portGiven ? Number(rawPort) : DEFAULT_PORT;
  if (!isPort(formPort)) return fail("port", "Port must be a whole number between 1 and 65535.");

  let host = String(rawHost ?? "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/+$/, "");
  if (!host) return fail("host", "Host is required.");
  if (/[/?#@\\\s]/.test(host)) {
    return fail("host", "Enter only a hostname or IP address, without a path or user name.");
  }

  let hostPort: string | undefined;
  const bracketed = /^\[([^\]]*)\](?::(.*))?$/.exec(host);
  if (bracketed) {
    if (!net.isIPv6(bracketed[1])) return fail("host", "That is not a valid IPv6 address.");
    [, host, hostPort] = bracketed;
  } else if (!net.isIPv6(host)) {
    const colon = host.indexOf(":");
    if (colon !== -1) {
      hostPort = host.slice(colon + 1);
      host = host.slice(0, colon);
    }
    // `10.0.0` or `10.0.0.300` is a mistyped address, not a hostname.
    const numeric = /^[\d.]+$/.test(host);
    if (host.length > 253 || (numeric ? !net.isIPv4(host) : !HOSTNAME.test(host))) {
      return fail(
        "host",
        numeric ? "That is not a valid IPv4 address." : "That is not a valid hostname or IP address.",
      );
    }
  }

  if (hostPort === undefined) return { ok: true, host, port: formPort };
  const port = /^\d{1,5}$/.test(hostPort) ? Number(hostPort) : NaN;
  if (!isPort(port)) {
    return fail("host", "The port after the host must be a number between 1 and 65535.");
  }
  // The form always submits the default, so only another value is a contradiction.
  if (formPort !== port && formPort !== DEFAULT_PORT) {
    return fail("host", `The host names port ${port}, but the API port field says ${formPort}.`);
  }
  return { ok: true, host, port };
}
