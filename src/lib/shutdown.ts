import "server-only";
import { openStreams } from "@/lib/metrics/live";
import { stopEmbeddedPoller } from "@/lib/metrics/poller";

/**
 * Graceful stop.
 *
 * Next.js already finishes open requests on SIGTERM and SIGINT, but a dashboard
 * tab holds an event stream that never ends by itself, so the process would wait
 * until it is killed. Close the streams and stop starting new collections.
 */

declare global {
  var __infraShutdownInstalled: boolean | undefined;
}

const FORCE_EXIT_MS = 15_000;

export function installShutdownHandler(): void {
  if (globalThis.__infraShutdownInstalled) return;
  globalThis.__infraShutdownInstalled = true;
  const stop = () => {
    stopEmbeddedPoller();
    for (const close of [...openStreams]) close();
    // A hanging upstream request must not delay the exit any longer than this.
    setTimeout(() => process.exit(143), FORCE_EXIT_MS).unref();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
