import { getCurrentUser } from "@/lib/auth/session";
import { subscribe, getLastTick, type LiveEvent } from "@/lib/metrics/live";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Server-Sent Events stream.
 *
 * Pushes a tick to the browser after each collection cycle so widgets can
 * refresh without polling. The stream sends a keep-alive comment every 25
 * seconds to survive idle timeouts in reverse proxies.
 *
 * SSE is used rather than WebSockets because the traffic is one-directional
 * and SSE reconnects automatically in the browser.
 */
export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return new Response("Unauthorized", { status: 401 });
  }

  const encoder = new TextEncoder();
  let unsubscribe: (() => void) | undefined;
  let keepAlive: NodeJS.Timeout | undefined;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (data: unknown, event?: string) => {
        try {
          const payload =
            (event ? `event: ${event}\n` : "") + `data: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {
          // The client disconnected between checks; cleanup runs below.
        }
      };

      const lastTick = getLastTick();
      send({ type: "connected", lastTick }, "ready");

      unsubscribe = subscribe((event: LiveEvent) => {
        send(event, event.type);
      });

      // Keep-alive comments prevent intermediary proxies from closing an idle
      // connection.
      keepAlive = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          // Ignore; the abort handler will clean up.
        }
      }, 25_000);

      request.signal.addEventListener("abort", () => {
        unsubscribe?.();
        if (keepAlive) clearInterval(keepAlive);
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      });
    },
    cancel() {
      unsubscribe?.();
      if (keepAlive) clearInterval(keepAlive);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
