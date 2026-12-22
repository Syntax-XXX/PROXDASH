import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import http, { type IncomingMessage } from "node:http";
import { parseTrustedProxies, resolveClientIp, type TrustedProxies } from "./client-ip";

/**
 * Access to the TCP peer address of the current request.
 *
 * Next.js exposes only headers to a route handler, and it passes a forged
 * `X-Forwarded-For` through unchanged. The instrumentation hook therefore
 * remembers the incoming message of every request in an AsyncLocalStorage.
 */

declare global {
  var __infraRequests: AsyncLocalStorage<IncomingMessage> | undefined;
  var __infraProxyHintShown: boolean | undefined;
}

export function installPeerTracking(): void {
  if (globalThis.__infraRequests) return;
  const requests = new AsyncLocalStorage<IncomingMessage>();
  globalThis.__infraRequests = requests;

  const proto = http.Server.prototype;
  const emit = proto.emit;
  proto.emit = function (this: http.Server, event: string | symbol, ...args: unknown[]) {
    if (event !== "request") return Reflect.apply(emit, this, [event, ...args]);
    return requests.run(args[0] as IncomingMessage, () =>
      Reflect.apply(emit, this, [event, ...args]),
    );
  } as typeof proto.emit;
}

let cached: { raw: string | undefined; list: TrustedProxies } | undefined;

export function trustedProxies(): TrustedProxies {
  const raw = process.env.TRUSTED_PROXIES;
  if (!cached || cached.raw !== raw) cached = { raw, list: parseTrustedProxies(raw) };
  return cached.list;
}

/** The client address, or null outside a request. */
export function currentClientIp(): string | null {
  const request = globalThis.__infraRequests?.getStore();
  if (!request) return null;
  const header = request.headers["x-forwarded-for"];
  const forwarded = Array.isArray(header) ? header.join(",") : header;
  const trusted = trustedProxies();
  const peer = request.socket.remoteAddress;
  // Next.js fills in a missing header with the peer address itself.
  if (forwarded && forwarded !== peer && trusted.size === 0 && !globalThis.__infraProxyHintShown) {
    globalThis.__infraProxyHintShown = true;
    console.warn(
      "[auth] Requests carry X-Forwarded-For, but TRUSTED_PROXIES is not set. Behind a " +
        "reverse proxy, all users currently count as one address for sign-in limits.",
    );
  }
  return resolveClientIp(peer, forwarded, trusted);
}
