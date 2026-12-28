import type { CookieOptions } from "@supabase/ssr";

export const SHARED_SUPABASE_COOKIE_DOMAIN = ".rankedceo.com";

const AUTH_TOKEN_COOKIE_RE = /^(sb-.+-auth-token)(?:\.(\d+))?$/;

function normalizeHostname(hostname: string | null | undefined): string {
  if (!hostname) return "";
  // Handle comma-separated x-forwarded-host values and optional :port.
  return hostname.split(",")[0].split(":")[0].trim().toLowerCase();
}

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
  const host = normalizeHostname(hostname);
  if (!host) return undefined;
  if (host === "rankedceo.com" || host.endsWith(".rankedceo.com")) {
    return SHARED_SUPABASE_COOKIE_DOMAIN;
  }
  return undefined;
}

/**
 * Returns true when `hostname` is a strict subdomain of `rankedceo.com`
 * (e.g. `audit.rankedceo.com`, `crm.rankedceo.com`, `qa.rankedceo.com`).
 *
 * Per RFC 6265 §5.3, on strict subdomains a host-only cookie (`domain=<host>`)
 * and a shared cookie (`domain=.rankedceo.com`) occupy distinct storage slots,
 * so expiring host-only removes ONLY the legacy shadow cookie while preserving
 * the shared session. On bare `rankedceo.com`, both share the same
 * `(name, "rankedceo.com", "/")` key, so expiring without `Domain` would delete
 * the shared session cookie itself.
 */
export function isSharedCookieSubdomain(
  hostname: string | null | undefined,
): boolean {
  const host = normalizeHostname(hostname);
  return host.endsWith(".rankedceo.com") && host !== "rankedceo.com";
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

export function getBrowserCookieOptions(
  hostname: string | null | undefined,
  protocol?: string,
): CookieOptions | undefined {
  const domain = getSupabaseCookieDomain(hostname);
  if (!domain) return undefined;
  return {
    domain,
    path: "/",
    sameSite: "lax",
    secure: protocol === "https:",
  };
}

export function getHostOnlyCookieOptions(
  options: CookieOptions = {},
): CookieOptions {
  const rest: CookieOptions = { ...options };
  delete rest.domain;
  return rest;
}

/**
 * Extracts the base Supabase auth-token family name for unchunked
 * (`sb-<ref>-auth-token`) and chunked (`sb-<ref>-auth-token.0`) cookies.
 * Returns `null` for non-auth-token cookies (including `-code-verifier`).
 */
export function getSupabaseAuthTokenFamily(name: string): string | null {
  const match = AUTH_TOKEN_COOKIE_RE.exec(name);
  return match ? match[1] : null;
}

/**
 * Serializes a raw `Set-Cookie` header that expires a legacy host-only cookie
 * (no `Domain` attribute). Used with `response.headers.append("Set-Cookie", …)`
 * on `NextResponse` so it coexists with `response.cookies.set` for the shared
 * `.rankedceo.com` cookie instead of being overwritten by ResponseCookies'
 * name-keyed map.
 */
export function serializeExpiredHostOnlyCookie(
  name: string,
  options: CookieOptions = {},
): string {
  const parts = [
    `${name}=`,
    `Path=${options.path || "/"}`,
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "Max-Age=0",
  ];
  if (options.sameSite === true) {
    parts.push("SameSite=Strict");
  } else if (typeof options.sameSite === "string" && options.sameSite) {
    parts.push(
      `SameSite=${options.sameSite.charAt(0).toUpperCase()}${options.sameSite.slice(1).toLowerCase()}`,
    );
  } else {
    parts.push("SameSite=Lax");
  }
  if (options.secure) parts.push("Secure");
  if (options.httpOnly) parts.push("HttpOnly");
  return parts.join("; ");
}

interface ParsedAuthFamily {
  counts: Map<string, number>;
  hasBase: boolean;
  hasChunks: boolean;
  maxChunkIndex: number;
}

function parseAuthTokenFamilies(
  cookieHeader: string | null | undefined,
): Map<string, ParsedAuthFamily> {
  const families = new Map<string, ParsedAuthFamily>();
  if (!cookieHeader) return families;

  for (const rawEntry of cookieHeader.split(";")) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const eqIdx = entry.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = entry.slice(0, eqIdx).trim();
    const match = AUTH_TOKEN_COOKIE_RE.exec(key);
    if (!match) continue;

    const familyName = match[1];
    const chunkStr = match[2];
    let info = families.get(familyName);
    if (!info) {
      info = {
        counts: new Map<string, number>(),
        hasBase: false,
        hasChunks: false,
        maxChunkIndex: -1,
      };
      families.set(familyName, info);
    }

    info.counts.set(key, (info.counts.get(key) ?? 0) + 1);
    if (chunkStr === undefined) {
      info.hasBase = true;
    } else {
      info.hasChunks = true;
      const idx = Number.parseInt(chunkStr, 10);
      if (Number.isSafeInteger(idx) && idx > info.maxChunkIndex) {
        info.maxChunkIndex = idx;
      }
    }
  }

  return families;
}

function expandFamilyCookieNames(
  familyName: string,
  info?: ParsedAuthFamily,
): string[] {
  const names = new Set<string>([familyName]);
  if (info) {
    for (const key of info.counts.keys()) {
      names.add(key);
    }
    for (let i = 0; i <= info.maxChunkIndex; i++) {
      names.add(`${familyName}.${i}`);
    }
  }
  return Array.from(names);
}

/**
 * Returns all cookie names belonging to the given auth-token family that exist
 * in an incoming `Cookie` header (or `RequestCookies` list), including the
 * unchunked base name and every `.0..max` chunk so shrinking chunk counts
 * (e.g. 3 legacy host-only chunks -> 2 shared chunks) never leave a trailing
 * `.2` shadow behind.
 */
export function collectAuthTokenFamilyNames(
  cookieHeader: string | null | undefined,
  familyName: string,
  extraNames: Iterable<string> = [],
): string[] {
  const families = parseAuthTokenFamilies(cookieHeader);
  const names = new Set<string>(
    expandFamilyCookieNames(familyName, families.get(familyName)),
  );
  for (const extra of extraNames) {
    if (getSupabaseAuthTokenFamily(extra) === familyName) {
      names.add(extra);
    }
  }
  return Array.from(names);
}

/**
 * Inspects a raw `Cookie` header and returns all cookie names belonging to any
 * auth-token family that exhibits duplicate cookie names or a mixed unchunked
 * + chunked layout (proving a legacy host-only shadow coexists with a shared
 * `.rankedceo.com` session).
 */
export function collectDuplicateOrMixedAuthTokenNames(
  cookieHeader: string | null | undefined,
): string[] {
  const families = parseAuthTokenFamilies(cookieHeader);
  const names = new Set<string>();
  for (const [familyName, info] of families) {
    const hasDuplicate = Array.from(info.counts.values()).some((c) => c > 1);
    const hasMixed = info.hasBase && info.hasChunks;
    if (hasDuplicate || hasMixed) {
      for (const name of expandFamilyCookieNames(familyName, info)) {
        names.add(name);
      }
    }
  }
  return Array.from(names);
}

export interface BrowserHostOnlyMigrationOptions {
  /**
   * Set to `true` immediately after shared `.rankedceo.com` cookies are
   * written or signed out so every host-only cookie in the token family is
   * expired even when no duplicate key name appears in `document.cookie`.
   */
  force?: boolean;
}

function expireHostOnlyBrowserCookie(name: string, isHttps: boolean): void {
  const securePart = isHttps ? "; Secure" : "";
  document.cookie = `${name}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; SameSite=Lax${securePart}`;
}

/**
 * Expires legacy host-only Supabase auth-token cookie families in the browser
 * on strict `*.rankedceo.com` subdomains while preserving `.rankedceo.com`
 * shared cookies.
 *
 * - On non-rankedceo hosts (`localhost`, `*.vercel.app`, custom domains) and
 *   on bare `rankedceo.com`, this is a no-op.
 * - When `force` is `false` (default, e.g. on initial page load), only token
 *   families with duplicate keys or mixed unchunked+chunked keys are expired,
 *   so a lone legacy host-only session is never dropped before refresh.
 * - When `force` is `true` (after `SIGNED_IN`, `TOKEN_REFRESHED`,
 *   `USER_UPDATED`, or `SIGNED_OUT`), the complete host-only family (base +
 *   all `.0..max` chunks) is expired, eliminating trailing `.2` shadows and
 *   post-logout host-only leftovers.
 */
export function migrateHostOnlyAuthCookieFamilies(
  options: BrowserHostOnlyMigrationOptions = {},
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (!isSharedCookieSubdomain(window.location.hostname)) return;

  try {
    const families = parseAuthTokenFamilies(document.cookie);
    if (families.size === 0) return;

    const isHttps = window.location.protocol === "https:";
    for (const [familyName, info] of families) {
      const hasDuplicate = Array.from(info.counts.values()).some((c) => c > 1);
      const hasMixed = info.hasBase && info.hasChunks;
      if (!options.force && !hasDuplicate && !hasMixed) continue;

      for (const cookieName of expandFamilyCookieNames(familyName, info)) {
        expireHostOnlyBrowserCookie(cookieName, isHttps);
      }
    }
  } catch {
    // document.cookie access blocked — safe to ignore
  }
}
