import "server-only";

/**
 * In-process pub/sub for live updates.
 *
 * The poller publishes a tick after each collection cycle; SSE handlers
 * subscribe and forward to the browser. This keeps the realtime path
 * dependency-free and works in a single-instance deployment.
 *
 * For a multi-instance deployment, replace the publish/subscribe calls with a
 * Postgres `LISTEN`/`NOTIFY` bridge — the event shape stays the same.
 */

export interface LiveEvent {
  type: "tick" | "alert" | "event" | "health" | "poller";
  at: string;
  /** Integration instances whose data changed in this tick. */
  instanceIds?: string[];
  payload?: Record<string, unknown>;
}

type Listener = (event: LiveEvent) => void;

declare global {
  var __infraLiveBus: Set<Listener> | undefined;
  var __infraOpenStreams: Set<() => void> | undefined;
}

/** Close functions of all open event streams; they would block a shutdown. */
export const openStreams: Set<() => void> = (globalThis.__infraOpenStreams ??= new Set());

function bus(): Set<Listener> {
  if (!globalThis.__infraLiveBus) globalThis.__infraLiveBus = new Set();
  return globalThis.__infraLiveBus;
}

export function subscribe(listener: Listener): () => void {
  bus().add(listener);
  return () => {
    bus().delete(listener);
  };
}

export function publish(event: LiveEvent): void {
  for (const listener of bus()) {
    try {
      listener(event);
    } catch (err) {
      // A broken subscriber must not stop the poller.
      console.error(
        "[live] listener threw:",
        err instanceof Error ? err.message : err,
      );
    }
  }
}

export function subscriberCount(): number {
  return bus().size;
}

/** Last tick timestamp, surfaced in the UI as "last updated". */
declare global {
  var __infraLastTick: { at: string; instanceIds: string[] } | undefined;
}

export function setLastTick(instanceIds: string[]): void {
  globalThis.__infraLastTick = { at: new Date().toISOString(), instanceIds };
}

export function getLastTick(): { at: string; instanceIds: string[] } | null {
  return globalThis.__infraLastTick ?? null;
}
