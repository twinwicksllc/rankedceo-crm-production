// =============================================================================
// Host routing decisions for the website-builder portal host
// (waas.rankedceo.com) and for portal links that arrive on other hosts.
//
// Pure functions so middleware.ts stays thin and the rules can be unit tested
// without Next or Supabase.
// =============================================================================

import { getPortalBaseUrl } from "./portal-url";

/** Path prefixes the portal host serves. Everything else is a neutral 404. */
const WAAS_PORTAL_ALLOWED_PREFIXES = [
  "/edit", // client portal (review-token gated)
  "/review", // review-token routes (admin links point at the crm host)
  "/api/", // server actions, uploads, Stripe return handling
  "/_next",
  "/privacy",
  "/terms",
] as const;

/** Internal route that renders the simple waas landing page. */
export const WAAS_LANDING_PATH = "/waas-landing";

/** Internal path that does not exist, so a rewrite to it renders the 404 page. */
export const WAAS_HOST_NOT_FOUND_PATH = "/__waas-host-not-found";

export type WaasPortalHostDecision =
  | { action: "landing" }
  | { action: "pass" }
  | { action: "not-found" };

function matchesPrefix(pathname: string, prefix: string): boolean {
  if (prefix.endsWith("/")) return pathname.startsWith(prefix);
  return pathname === prefix || pathname.startsWith(prefix + "/");
}

/** What the waas portal host does with a request path. */
export function decideWaasPortalHost(pathname: string): WaasPortalHostDecision {
  if (pathname === "/") return { action: "landing" };
  if (WAAS_PORTAL_ALLOWED_PREFIXES.some((p) => matchesPrefix(pathname, p))) {
    return { action: "pass" };
  }
  return { action: "not-found" };
}

/** True for portal paths that move to the waas host: /edit and /edit/... */
export function isPortalPath(pathname: string): boolean {
  return matchesPrefix(pathname, "/edit");
}

/**
 * Absolute URL on the waas host for a portal path that was requested on another
 * host. Preserves path and query string. Returns null if `pathname` is not a
 * portal path.
 */
export function portalRedirectTarget(
  pathname: string,
  search: string,
): string | null {
  if (!isPortalPath(pathname)) return null;
  return `${getPortalBaseUrl()}${pathname}${search}`;
}

/** The crm-host redirect is dark until PORTAL_REDIRECT_CRM=1 is set. */
export function isCrmPortalRedirectEnabled(
  value: string | undefined = process.env.PORTAL_REDIRECT_CRM,
): boolean {
  return value === "1" || value?.toLowerCase() === "true";
}
