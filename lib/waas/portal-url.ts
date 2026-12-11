// =============================================================================
// Portal URL helper
//
// The client portal (app/edit/[reviewToken]) is served on the dedicated
// website-builder host. Every place that links a customer to the portal must
// build the URL here so the host is configured in exactly one place.
//
// Safe in both server and client code: NEXT_PUBLIC_* is inlined at build time.
// =============================================================================

export const DEFAULT_PORTAL_URL = "https://waas.rankedceo.com";

/** A real review token: `crypto.randomUUID()` with the dashes removed. */
const REVIEW_TOKEN_RE = /^[0-9a-f]{32}$/i;

/** True only for a genuine review token (never a dashed tenant UUID). */
export function isReviewToken(value: string | null | undefined): value is string {
  return typeof value === "string" && REVIEW_TOKEN_RE.test(value);
}

/** Portal origin without a trailing slash. */
export function getPortalBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_PORTAL_URL?.trim();
  return (raw && raw.length > 0 ? raw : DEFAULT_PORTAL_URL).replace(/\/+$/, "");
}

/**
 * Absolute portal URL for a review token, e.g.
 * https://waas.rankedceo.com/edit/<token>?tab=overview
 * Returns null when `token` is not a real review token, so callers never
 * render a link that is certain to 404.
 */
export function getPortalUrl(
  token: string | null | undefined,
  tab?: string,
): string | null {
  if (!isReviewToken(token)) return null;
  const base = `${getPortalBaseUrl()}/edit/${token}`;
  return tab ? `${base}?tab=${encodeURIComponent(tab)}` : base;
}
