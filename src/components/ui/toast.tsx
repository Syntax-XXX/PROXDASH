"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Info, TriangleAlert, X, XCircle } from "lucide-react";
import { cn } from "@/lib/utils/cn";

/**
 * Toast notifications.
 *
 * Used for the result of user-initiated actions (connection tests, saves).
 * Rendered through a portal so toasts are never clipped by a card or modal.
 */

export type ToastTone = "success" | "error" | "warning" | "info";

interface Toast {
  id: string;
  title: string;
  description?: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (input: { title: string; description?: string; tone?: ToastTone }) => void;
  dismiss: (id: string) => void;
}

const ToastContext = React.createContext<ToastContextValue | null>(null);

const TONE_STYLES: Record<ToastTone, { icon: React.ReactNode; className: string }> = {
  success: {
    icon: <CheckCircle2 className="h-4 w-4 text-success" />,
    className: "border-success/30",
  },
  error: {
    icon: <XCircle className="h-4 w-4 text-danger" />,
    className: "border-danger/30",
  },
  warning: {
    icon: <TriangleAlert className="h-4 w-4 text-warning" />,
    className: "border-warning/30",
  },
  info: {
    icon: <Info className="h-4 w-4 text-info" />,
    className: "border-info/30",
  },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);
  // The portal target only exists in the browser. Deferring the flag keeps the
  // first paint identical on the server and the client.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    const timer = globalThis.setTimeout(() => setMounted(true), 0);
    return () => globalThis.clearTimeout(timer);
  }, []);

  const dismiss = React.useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = React.useCallback<ToastContextValue["toast"]>(
    ({ title, description, tone = "info" }) => {
      const id = Math.random().toString(36).slice(2);
      setToasts((prev) => [...prev.slice(-4), { id, title, description, tone }]);
      window.setTimeout(() => dismiss(id), tone === "error" ? 9000 : 5000);
    },
    [dismiss],
  );

  const value = React.useMemo(() => ({ toast, dismiss }), [toast, dismiss]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      {mounted &&
        createPortal(
          <div
            className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-full max-w-sm flex-col gap-2"
            role="region"
            aria-label="Notifications"
          >
            {toasts.map((t) => (
              <div
                key={t.id}
                role="status"
                className={cn(
                  "pointer-events-auto flex animate-slide-up items-start gap-3 rounded-lg border bg-surface-overlay p-3 shadow-popover",
                  TONE_STYLES[t.tone].className,
                )}
              >
                <div className="mt-0.5 shrink-0">{TONE_STYLES[t.tone].icon}</div>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-text">{t.title}</p>
                  {t.description && (
                    <p className="mt-0.5 break-words text-xs leading-relaxed text-muted">
                      {t.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(t.id)}
                  aria-label="Dismiss notification"
                  className="shrink-0 rounded p-0.5 text-subtle transition-colors hover:text-text"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = React.useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside ToastProvider");
  return ctx;
}
