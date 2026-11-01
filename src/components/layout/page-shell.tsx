import "server-only";
import { redirect } from "next/navigation";
import { getCurrentUser, type SessionUser } from "@/lib/auth/session";
import { buildNavigation } from "@/lib/navigation";
import { ensureBootstrapped } from "@/lib/bootstrap";
import { AppShell } from "./app-shell";
import { CollectionStatus } from "./collection-status";

/**
 * Server-side page wrapper.
 *
 * Resolves the session and navigation, redirecting to the login page when
 * unauthenticated. Every authenticated page renders through this so the shell,
 * navigation, and alert badge stay consistent.
 */
export async function PageShell({
  children,
  title,
  description,
  actions,
}: {
  children: React.ReactNode;
  title?: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  await ensureBootstrapped();
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { groups, alertCount } = await buildNavigation();

  return (
    <AppShell
      groups={groups}
      user={{ name: user.name, email: user.email, role: user.role }}
      alertCount={alertCount}
      title={title}
      description={description}
      actions={actions}
    >
      <CollectionStatus />
      {children}
    </AppShell>
  );
}

/** Convenience accessor for pages that need the current user. */
export async function requirePageUser(): Promise<SessionUser> {
  await ensureBootstrapped();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
