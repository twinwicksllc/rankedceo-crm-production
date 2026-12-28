"use client";

import { createBrowserClient } from "@supabase/ssr";
import {
  type AuthChangeEvent,
  type SupabaseClient,
} from "@supabase/supabase-js";
import {
  getBrowserCookieOptions,
  isSharedCookieSubdomain,
  migrateHostOnlyAuthCookieFamilies,
} from "./cookie-domain";

// ---------------------------------------------------------------------------
// Audit-specific Supabase browser client
//
// Uses implicit flow (not PKCE) to avoid cross-subdomain PKCE mismatch.
//
// IMPORTANT: We do NOT set a custom storageKey here — we use the default
// key so that the session cookie written by this client is readable by
// the server-side createClient() in lib/supabase/server.ts.
//
// The @supabase/ssr createBrowserClient stores sessions in cookies named:
//   sb-<project-ref>-auth-token
// The server client reads the same cookie name, so they must match.
//
// Shares the unified cookie-domain policy (`cookie-domain.ts`) with all other
// Supabase clients so `audit.rankedceo.com` writes `.rankedceo.com` cookies
// instead of host-only cookies and migrates/clears legacy host-only shadows
// on login, token refresh, and sign-out.
// ---------------------------------------------------------------------------

const AUDIT_AUTH_OPTIONS = {
  flowType: "implicit" as const,
  // Do NOT set detectSessionInUrl:true on the login page client.
  // When true, the Supabase browser client calls history.replaceState()
  // to strip tokens from the URL on mount.  In Next.js App Router that
  // triggers a navigation event which re-evaluates useSearchParams(),
  // causing a re-render loop.  Token extraction from the URL is handled
  // exclusively by /audit/auth/confirm (the OAuth callback page).
  detectSessionInUrl: false,
  persistSession: true,
  autoRefreshToken: true,
  // No custom storageKey — must match what the server client reads
};

let _auditClient: SupabaseClient | null = null;

function attachAuditHostOnlyMigration(client: SupabaseClient): void {
  if (typeof window === "undefined") return;
  if (!isSharedCookieSubdomain(window.location.hostname)) return;

  migrateHostOnlyAuthCookieFamilies({ force: false });

  if (typeof client.auth?.onAuthStateChange === "function") {
    client.auth.onAuthStateChange((event: AuthChangeEvent) => {
      if (
        event === "SIGNED_IN" ||
        event === "TOKEN_REFRESHED" ||
        event === "SIGNED_OUT" ||
        event === "USER_UPDATED"
      ) {
        migrateHostOnlyAuthCookieFamilies({ force: true });
      } else if (event === "INITIAL_SESSION") {
        migrateHostOnlyAuthCookieFamilies({ force: false });
      }
    });
  }
}

export function createAuditClient(): SupabaseClient {
  if (typeof window === "undefined") {
    return createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: AUDIT_AUTH_OPTIONS },
    );
  }
  if (!_auditClient) {
    const cookieOptions = getBrowserCookieOptions(
      window.location.hostname,
      window.location.protocol,
    );
    _auditClient = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: AUDIT_AUTH_OPTIONS,
        ...(cookieOptions ? { cookieOptions } : {}),
      },
    );
    attachAuditHostOnlyMigration(_auditClient);
  }
  return _auditClient;
}
