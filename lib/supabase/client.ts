import { createBrowserClient } from "@supabase/ssr";
import {
  type Session,
  type AuthChangeEvent,
  type SupabaseClient,
} from "@supabase/supabase-js";
import * as React from "react";
import {
  getBrowserCookieOptions,
  getSupabaseAuthTokenFamily,
  getSupabaseCookieDomain,
  isSharedCookieSubdomain,
  migrateHostOnlyAuthCookieFamilies,
} from "./cookie-domain";

// ---------------------------------------------------------------------------
// Auth storage/cookie normalization & host-only token-family migration
//
// Host-only cookie-family migration runs outside the one-time sessionStorage
// tab guard (and again on auth state changes) so duplicate/trailing-chunk
// shadows created by a later refresh in the same tab are always cleaned up.
// localStorage / PKCE cleanup remains guarded once per tab session.
// ---------------------------------------------------------------------------

function runStorageNormalization() {
  if (typeof window === "undefined") return;

  // Always check for duplicate or mixed (base + chunked) host-only auth-token
  // families on *.rankedceo.com subdomains, even if the one-time storage pass
  // already ran earlier in this tab.
  migrateHostOnlyAuthCookieFamilies({ force: false });

  // Guard: only run localStorage / PKCE / legacy JSON normalization once per tab
  const FLAG = "__sb_norm_done";
  try {
    if (window.sessionStorage.getItem(FLAG) === "1") return;
    window.sessionStorage.setItem(FLAG, "1");
  } catch {
    // sessionStorage may be blocked (private browsing, sandboxed iframe)
  }

  // --- 1. Fix malformed localStorage auth tokens ---
  try {
    const ls = window.localStorage;
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key || !key.startsWith("sb-") || !key.endsWith("-auth-token"))
        continue;
      const raw = ls.getItem(key);
      if (!raw || raw.startsWith("base64-")) continue;
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === "string") {
          const reparsed = JSON.parse(parsed);
          if (reparsed && typeof reparsed === "object") {
            ls.setItem(key, JSON.stringify(reparsed));
            continue;
          }
        }
        if (!parsed || typeof parsed !== "object") {
          ls.removeItem(key);
        }
      } catch {
        ls.removeItem(key);
      }
    }
  } catch {
    // localStorage may be blocked (private browsing, etc.) — safe to ignore
  }

  // --- 2. Clear stale PKCE / OAuth transient keys from both storages ---
  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      const toRemove: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key || !key.startsWith("sb-")) continue;
        const lower = key.toLowerCase();
        if (
          lower.includes("code-verifier") ||
          lower.includes("pkce") ||
          lower.includes("oauth")
        ) {
          toRemove.push(key);
        }
      }
      toRemove.forEach((k) => storage.removeItem(k));
    }
  } catch {
    // Safe to ignore
  }

  // --- 3. Normalize legacy double-encoded JSON auth cookies (never delete SDK-encoded values) ---
  try {
    const cookieStr = document.cookie; // single read
    const entries = cookieStr
      .split(";")
      .map((c) => c.trim())
      .filter(Boolean);
    const sharedDomain = getSupabaseCookieDomain(window.location.hostname);
    const isSubdomain = isSharedCookieSubdomain(window.location.hostname);
    const isHttps = window.location.protocol === "https:";

    for (const entry of entries) {
      const eqIdx = entry.indexOf("=");
      if (eqIdx < 0) continue;
      const key = entry.slice(0, eqIdx).trim();
      const rawValue = entry.slice(eqIdx + 1);

      // Only inspect unchunked sb-*-auth-token cookies; leave chunks (.0, .1, ...)
      // and non-token cookies (e.g. -code-verifier) untouched.
      const family = getSupabaseAuthTokenFamily(key);
      if (!family || key !== family) continue;

      let decoded: string;
      try {
        decoded = decodeURIComponent(rawValue || "");
      } catch {
        // Leave non-URI-encoded / SDK-managed values for Supabase to decode.
        continue;
      }

      // @supabase/ssr encodes session cookies with a "base64-" prefix rather
      // than plain JSON. Leave SDK-encoded values for Supabase to decode.
      if (!decoded || decoded.startsWith("base64-")) continue;

      try {
        const parsed = JSON.parse(decoded);
        if (typeof parsed === "string") {
          try {
            const reparsed = JSON.parse(parsed);
            if (reparsed && typeof reparsed === "object") {
              const domainPart = sharedDomain ? `; domain=${sharedDomain}` : "";
              const securePart = isHttps ? "; Secure" : "";
              document.cookie = `${key}=${encodeURIComponent(JSON.stringify(reparsed))}; Path=/; SameSite=Lax${domainPart}${securePart}`;
            }
          } catch {
            /* inner JSON invalid — leave it for Supabase */
          }
        } else if (!parsed || typeof parsed !== "object") {
          if (!sharedDomain || isSubdomain) {
            expireCookie(key, undefined, isHttps);
          }
          if (sharedDomain) {
            expireCookie(key, sharedDomain, isHttps);
          }
        }
      } catch {
        // Non-JSON values may be SDK-encoded; leave them for Supabase to decode
        // rather than deleting the session cookie.
      }
    }
  } catch {
    // document.cookie access blocked — safe to ignore
  }
}

function expireCookie(name: string, domain?: string, isHttps = false) {
  const domainPart = domain ? `; domain=${domain}` : "";
  const securePart = isHttps ? "; Secure" : "";
  document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; SameSite=Lax${domainPart}${securePart}`;
}

function attachHostOnlyCookieMigration(client: SupabaseClient): void {
  if (typeof window === "undefined") return;
  if (!isSharedCookieSubdomain(window.location.hostname)) return;

  // Clean up any pre-existing duplicate or mixed host-only family before the
  // client reads its first session.
  migrateHostOnlyAuthCookieFamilies({ force: false });

  // Whenever the client writes shared .rankedceo.com cookies (login, token
  // refresh, user update) or signs out later in the same tab, expire the
  // complete legacy host-only token family (base + all .0..N chunks) so
  // trailing chunks like .2 cannot corrupt refreshed sessions and logout
  // leaves no host-only cookies behind.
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

// ---------------------------------------------------------------------------
// Supabase browser client
// createClient() is intentionally lightweight — normalization runs separately
// at app boot (see below) while host-only cookie-family migration also reacts
// to every auth state transition (login, refresh, sign-out).
// ---------------------------------------------------------------------------

// Typed alias so callers and hooks have a stable, explicit return type
type BrowserSupabaseClient = SupabaseClient;

let _client: BrowserSupabaseClient | null = null;

export function createClient(): BrowserSupabaseClient {
  if (typeof window === "undefined") {
    return createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
  }
  if (!_client) {
    const cookieOptions = getBrowserCookieOptions(
      window.location.hostname,
      window.location.protocol,
    );
    _client = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      cookieOptions ? { cookieOptions } : undefined,
    );
    attachHostOnlyCookieMigration(_client);
  }
  return _client;
}

// Run normalization once at module load time (browser only).
if (typeof window !== "undefined") {
  setTimeout(runStorageNormalization, 0);
}

// ---------------------------------------------------------------------------
// useSession hook
// ---------------------------------------------------------------------------

export function useSession() {
  const [session, setSession] = React.useState<Session | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const supabase: BrowserSupabaseClient = createClient();

    // Explicit void to satisfy no-floating-promises; typed via getSession return
    void supabase.auth
      .getSession()
      .then(({ data }: { data: { session: Session | null } }) => {
        setSession(data.session);
        setLoading(false);
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      (_event: AuthChangeEvent, s: Session | null) => {
        setSession(s);
        setLoading(false);
      },
    );

    return () => subscription.unsubscribe();
  }, []);

  return { data: session, loading };
}
