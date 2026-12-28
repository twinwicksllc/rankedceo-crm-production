// =============================================================================
// WaaS Preview URL Builder
//
// Builds same-host relative preview URLs that resolve through the existing app
// hosts (crm.rankedceo.com / waas.rankedceo.com per middleware.ts), never
// targeting the non-resolving app.rankedceo.com host or pre-empting F6
// wildcard subdomains.
//
// Prefers the token-gated `/edit/[reviewToken]/preview` renderer because it
// renders the tenant's built site in `previewMode` even before launch
// (`tenant.status !== "active"`), whereas `/_sites/[slug]` shows Coming Soon
// for non-active tenants.
// =============================================================================

export function buildAdminPreviewUrl(input: {
  reviewToken?: string | null;
  slug?: string | null;
  /**
   * `"active"` asks the token-gated preview route to render from
   * `tenant_site_config.active_sections_json` (matching the live renderer)
   * rather than preferring `tenant_site_variants.sections_json`.
   */
  source?: "active" | "variant";
  /**
   * Specific `tenant_site_variants.variant_index` to preview inside the
   * token-gated preview route (used by the admin AI Variants panel).
   */
  variant?: number | null;
}): string | null {
  const token =
    typeof input.reviewToken === "string" ? input.reviewToken.trim() : "";
  if (token) {
    const base = `/edit/${encodeURIComponent(token)}/preview`;
    const params = new URLSearchParams();
    if (input.source === "active") {
      params.set("source", "active");
    }
    if (
      typeof input.variant === "number" &&
      Number.isInteger(input.variant) &&
      input.variant >= 0
    ) {
      params.set("variant", String(input.variant));
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug) {
    return `/_sites/${encodeURIComponent(slug)}`;
  }
  return null;
}

export function parsePreviewVariantParam(
  raw: string | string[] | undefined | null,
): number | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

export function buildClientPreviewUrl(reviewToken: string): string {
  return `/edit/${encodeURIComponent(reviewToken.trim())}/preview`;
}
