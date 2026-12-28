import type { CookieOptions } from "@supabase/ssr";

export const SHARED_SUPABASE_COOKIE_DOMAIN = ".rankedceo.com";

/**
 * Returns the cookie domain for Supabase auth cookies on the given host,
 * or `undefined` for host-only cookies (localhost, Vercel previews, custom
 * tenant domains).
 *
 * All Supabase clients (browser, server, middleware, OAuth callback) MUST
 * share this policy so login, refresh, and sign-out always write and remove
 * cookies with the same `domain` attribute — preventing duplicate host-only
 * vs. wildcard cookies and stale-cookie-first token revocation.
 */
export function getSupabaseCookieDomain(
  hostname: string | null | undefined,
): string | undefined {
  if (!hostname) return undefined;
  const host = hostname.split(":")[0].trim().toLowerCase();
  if (host === "rankedceo.com" || host.endsWith(".rankedceo.com")) {
    return SHARED_SUPABASE_COOKIE_DOMAIN;
  }
  return undefined;
}

export function withSupabaseCookieDomain(
  hostname: string | null | undefined,
  options: CookieOptions = {},
  extra?: Pick<CookieOptions, "sameSite" | "secure">,
): CookieOptions {
  const domain = getSupabaseCookieDomain(hostname);
  if (!domain) return options;
  return {
    ...options,
    ...(extra ?? {}),
    domain,
  };
}
