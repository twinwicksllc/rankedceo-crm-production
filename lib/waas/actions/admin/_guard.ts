// RankedCEO WaaS — Platform-admin guard for admin server actions
// (no 'use server' — helpers only).
//
// Every export of a "use server" file is a publicly invocable server action.
// The admin layout (app/admin/layout.tsx) only protects the page, not a direct
// call to the action, so each admin-only action checks here first.
//
// Token-authorized actions (client-review.ts: the *ByReviewToken family and the
// review/edit session reads) are authorized by the review token, NOT by this
// guard. Do not add it to them: the client has no admin session.

import { isPlatformAdmin, type AdminCandidate } from "@/lib/auth/admin";

export const ADMIN_REQUIRED_ERROR = "Admin access required.";

export interface AdminGuardDeps {
  /** Resolves the signed-in user and a client usable by isPlatformAdmin. */
  getSession: () => Promise<{
    client: Parameters<typeof isPlatformAdmin>[0];
    user: AdminCandidate | null;
  }>;
  isAdmin: typeof isPlatformAdmin;
}

async function defaultSession(): ReturnType<AdminGuardDeps["getSession"]> {
  // Imported lazily so the pure guard logic can be unit tested without the
  // Next.js request context.
  const { createClient } = await import("@/lib/supabase/server");
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  return { client, user };
}

/** True only when the current request is signed in as a platform admin. */
export async function isCurrentUserPlatformAdmin(
  deps: AdminGuardDeps = { getSession: defaultSession, isAdmin: isPlatformAdmin },
): Promise<boolean> {
  try {
    const { client, user } = await deps.getSession();
    if (!user) return false;
    return await deps.isAdmin(client, user);
  } catch {
    return false;
  }
}

/**
 * Returns null when the caller is a platform admin, otherwise a failed
 * ActionResult to return straight from the action:
 *
 *   const denied = await adminGuard();
 *   if (denied) return denied;
 */
export async function adminGuard(
  deps?: AdminGuardDeps,
): Promise<{ success: false; error: string } | null> {
  if (await isCurrentUserPlatformAdmin(deps)) return null;
  return { success: false, error: ADMIN_REQUIRED_ERROR };
}

/** Signed-in user's id for audit fields (e.g. who placed a hold); "admin" if unknown. */
export async function currentAdminUserId(
  deps: Pick<AdminGuardDeps, "getSession"> = { getSession: defaultSession },
): Promise<string> {
  try {
    const { user } = await deps.getSession();
    return (user as { id?: string } | null)?.id ?? "admin";
  } catch {
    return "admin";
  }
}
