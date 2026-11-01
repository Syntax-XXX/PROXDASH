"use client";

import * as React from "react";

/**
 * Live data hooks.
 *
 * `useLiveRefresh` subscribes to the server-sent event stream and re-runs a
 * fetch when a collection cycle completes. It also polls as a fallback, so the
 * UI still updates if SSE is blocked by a proxy.
 *
 * `useApi` is a small data-fetching hook with abort handling, so a component
 * that unmounts or changes filters cannot apply a stale response.
 */

/**
 * A dashboard renders many live widgets at once. Browsers cap concurrent
 * connections per origin (six over HTTP/1.1), and an EventSource holds its
 * connection open forever, so one stream per widget starves the plain fetches
 * queued behind them. Every hook therefore shares a single reference-counted
 * stream; the connection closes when the last subscriber unmounts.
 */
type LiveListener = () => void;

const LIVE_EVENTS = ["tick", "alert", "event", "health", "poller"] as const;

const sharedStream = {
  source: null as EventSource | null,
  connected: false,
  retry: undefined as ReturnType<typeof setTimeout> | undefined,
  listeners: new Set<LiveListener>(),
  stateListeners: new Set<(connected: boolean) => void>(),
};

function setSharedConnected(connected: boolean) {
  if (sharedStream.connected === connected) return;
  sharedStream.connected = connected;
  for (const listener of sharedStream.stateListeners) listener(connected);
}

function emitTick() {
  for (const listener of sharedStream.listeners) listener();
}

function openSharedStream() {
  if (sharedStream.source || sharedStream.listeners.size === 0) return;
  let source: EventSource;
  try {
    source = new EventSource("/api/stream");
  } catch {
    scheduleReconnect();
    return;
  }
  sharedStream.source = source;

  source.addEventListener("ready", () => setSharedConnected(true));
  for (const name of LIVE_EVENTS) source.addEventListener(name, emitTick);

  source.onerror = () => {
    setSharedConnected(false);
    source.close();
    if (sharedStream.source === source) sharedStream.source = null;
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (sharedStream.retry !== undefined || sharedStream.listeners.size === 0) return;
  sharedStream.retry = setTimeout(() => {
    sharedStream.retry = undefined;
    openSharedStream();
  }, 15_000);
}

function subscribeLive(listener: LiveListener, onState: (connected: boolean) => void) {
  sharedStream.listeners.add(listener);
  sharedStream.stateListeners.add(onState);
  onState(sharedStream.connected);
  openSharedStream();

  return () => {
    sharedStream.listeners.delete(listener);
    sharedStream.stateListeners.delete(onState);
    if (sharedStream.listeners.size === 0) {
      if (sharedStream.retry !== undefined) {
        clearTimeout(sharedStream.retry);
        sharedStream.retry = undefined;
      }
      sharedStream.source?.close();
      sharedStream.source = null;
      setSharedConnected(false);
    }
  };
}

export function useLiveRefresh(
  refresh: () => void,
  options: { enabled?: boolean; fallbackIntervalMs?: number } = {},
): { connected: boolean; lastUpdate: number | null } {
  const { enabled = true, fallbackIntervalMs = 60_000 } = options;
  const [connected, setConnected] = React.useState(false);
  const [lastUpdate, setLastUpdate] = React.useState<number | null>(null);
  // Keep the latest callback without resubscribing the stream. The assignment
  // happens in an effect because a ref must not be written during render.
  const refreshRef = React.useRef(refresh);
  React.useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  React.useEffect(() => {
    if (!enabled || typeof window === "undefined") return;

    let fallback: number | undefined;
    let closed = false;

    const onTick = () => {
      refreshRef.current();
      setLastUpdate(Date.now());
    };

    const startFallback = () => {
      if (fallback !== undefined) return;
      fallback = window.setInterval(onTick, fallbackIntervalMs);
    };
    const stopFallback = () => {
      if (fallback === undefined) return;
      window.clearInterval(fallback);
      fallback = undefined;
    };

    const unsubscribe = subscribeLive(onTick, (isConnected) => {
      if (closed) return;
      setConnected(isConnected);
      // Only poll while the shared stream is down.
      if (isConnected) stopFallback();
      else startFallback();
    });

    return () => {
      closed = true;
      stopFallback();
      unsubscribe();
    };
  }, [enabled, fallbackIntervalMs]);

  return { connected, lastUpdate };
}

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  refresh: () => void;
  updatedAt: number | null;
  connected: boolean;
}

/** Fetch JSON from an API route, with abort handling and a manual refresh. */
export function useApi<T>(
  url: string | null,
  options: { live?: boolean; fallbackIntervalMs?: number } = {},
): ApiState<T> {
  const { live = false, fallbackIntervalMs } = options;
  const [data, setData] = React.useState<T | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [updatedAt, setUpdatedAt] = React.useState<number | null>(null);
  const [nonce, setNonce] = React.useState(0);
  const controllerRef = React.useRef<AbortController | null>(null);
  const hasDataRef = React.useRef(false);

  React.useEffect(() => {
    if (!url) {
      const timer = globalThis.setTimeout(() => setLoading(false), 0);
      return () => globalThis.clearTimeout(timer);
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    // Only show the skeleton on the first load, so refreshes do not flash.
    if (!hasDataRef.current) setLoading(true);

    (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (res.status === 401) {
          // The session expired mid-session. A full navigation (rather than a
          // client-side route change) clears any client state that assumed an
          // authenticated user, so this deliberately leaves the Next router.
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          globalThis.location.assign("/login");
          return;
        }
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `Request failed with status ${res.status}`);
        }
        const json = (await res.json()) as T;
        hasDataRef.current = true;
        setData(json);
        setError(null);
        setUpdatedAt(Date.now());
      } catch (err) {
        if ((err as Error).name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Request failed");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [url, nonce]);

  const refresh = React.useCallback(() => setNonce((n) => n + 1), []);
  const { connected } = useLiveRefresh(refresh, {
    enabled: live,
    fallbackIntervalMs,
  });

  return { data, error, loading, refresh, updatedAt, connected };
}

/**
 * Returns the current time and re-renders on an interval, so "updated Ns ago"
 * labels stay accurate without every consumer wiring its own timer.
 */
export function useTicker(intervalMs = 1000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}
