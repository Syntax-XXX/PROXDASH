import net from "node:net";

/**
 * Works out which address a request really came from.
 *
 * `X-Forwarded-For` is written by whoever sends the request, so it only counts
 * when the direct peer is a proxy the operator listed in `TRUSTED_PROXIES`.
 * The list is read from the right: every trusted hop appended the address it
 * saw, and the first address that is not a trusted hop is the client.
 */

export interface TrustedProxies {
  matches(ip: string): boolean;
  readonly size: number;
}

/** Strip a port, brackets, a zone id and the IPv4-mapped IPv6 prefix. */
export function normalizeIp(value: string | null | undefined): string | null {
  let ip = (value ?? "").trim();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed) ip = bracketed[1];
  else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) ip = ip.slice(0, ip.lastIndexOf(":"));
  ip = ip.replace(/%.*$/, "");
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) ip = mapped[1];
  return net.isIP(ip) ? ip.toLowerCase() : null;
}

/** Parse a comma-separated list of addresses and CIDR ranges. Throws on a typo. */
export function parseTrustedProxies(raw: string | undefined): TrustedProxies {
  const list = new net.BlockList();
  let size = 0;
  for (const entry of (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [address, prefix, ...rest] = entry.split("/");
    const family = net.isIP(address);
    const bits = prefix === undefined ? undefined : Number(prefix);
    const max = family === 6 ? 128 : 32;
    if (
      family === 0 ||
      rest.length > 0 ||
      (bits !== undefined && (!/^\d+$/.test(prefix) || bits > max))
    ) {
      throw new Error(`TRUSTED_PROXIES contains an invalid entry: "${entry}"`);
    }
    const type = family === 6 ? "ipv6" : "ipv4";
    if (bits === undefined) list.addAddress(address, type);
    else list.addSubnet(address, bits, type);
    size += 1;
  }
  return {
    size,
    matches: (ip) => list.check(ip, net.isIP(ip) === 6 ? "ipv6" : "ipv4"),
  };
}

export function resolveClientIp(
  peer: string | null | undefined,
  forwardedFor: string | null | undefined,
  trusted: TrustedProxies,
): string | null {
  let client = normalizeIp(peer);
  if (!client || !trusted.matches(client)) return client;
  const hops = (forwardedFor ?? "").split(",").filter((s) => s.trim());
  for (const hop of hops.reverse()) {
    const ip = normalizeIp(hop);
    // Nothing left of an unreadable entry can be trusted either.
    if (!ip) break;
    client = ip;
    if (!trusted.matches(ip)) break;
  }
  return client;
}

/** One IPv6 customer usually controls a whole /64, so it counts as one address. */
export function rateLimitBucket(ip: string | null): string {
  if (!ip) return "unknown";
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups
    .slice(0, 4)
    .map((g) => Number.parseInt(g || "0", 16).toString(16))
    .join(":")}::/64`;
}
