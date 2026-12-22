import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getCurrentUser, sessionCookieSecure } from "@/lib/auth/session";
import { ensureBootstrapped, hasUsers } from "@/lib/bootstrap";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };
export const dynamic = "force-dynamic";

/**
 * Sign-in page.
 *
 * Shows setup guidance when no administrator exists yet, so a fresh deployment
 * is not a dead end.
 */
export default async function LoginPage() {
  await ensureBootstrapped();
  const user = await getCurrentUser();
  if (user) redirect("/");

  const accountsExist = await hasUsers();

  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden px-4">
      {/* Ambient background: subtle grid and a soft accent glow. */}
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.35]"
        style={{
          backgroundImage:
            "linear-gradient(hsl(var(--border)) 1px, transparent 1px), linear-gradient(90deg, hsl(var(--border)) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
          maskImage: "radial-gradient(ellipse 80% 60% at 50% 0%, black, transparent)",
          WebkitMaskImage: "radial-gradient(ellipse 80% 60% at 50% 0%, black, transparent)",
        }}
      />
      <div className="pointer-events-none absolute -top-40 left-1/2 h-80 w-[36rem] -translate-x-1/2 rounded-full bg-accent/20 blur-[120px]" />

      <div className="relative w-full max-w-sm animate-slide-up">
        <div className="mb-6 flex flex-col items-center text-center">
          <span className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-accent text-accent-foreground shadow-lg">
            <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
              <path
                fill="currentColor"
                d="M12 2 3 7v10l9 5 9-5V7l-9-5Zm0 2.3 6.5 3.6L12 11.5 5.5 7.9 12 4.3ZM5 9.6l6 3.3v6.5l-6-3.3V9.6Zm8 9.8v-6.5l6-3.3v6.5l-6 3.3Z"
              />
            </svg>
          </span>
          <h1 className="text-lg font-semibold tracking-tight text-text">
            Infrastructure Dashboard
          </h1>
          <p className="mt-1 text-xs text-muted">
            Modular monitoring for your infrastructure.
          </p>
        </div>

        <div className="rounded-xl border border-border bg-surface p-5 shadow-card">
          <LoginForm requiresHttps={sessionCookieSecure()} />
        </div>

        {!accountsExist && (
          <p className="mt-4 rounded-md border border-warning/25 bg-warning/10 px-3 py-2 text-[11px] leading-relaxed text-warning">
            There is no account yet. Set{" "}
            <code className="font-mono">BOOTSTRAP_ADMIN_PASSWORD</code> (at least 10
            characters) in your environment file and restart the application to create the
            first administrator.
          </p>
        )}
      </div>
    </div>
  );
}
