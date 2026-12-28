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
}): string | null {
  const token =
    typeof input.reviewToken === "string" ? input.reviewToken.trim() : "";
  if (token) {
    const base = `/edit/${encodeURIComponent(token)}/preview`;
    return input.source === "active" ? `${base}?source=active` : base;
  }
  const slug = typeof input.slug === "string" ? input.slug.trim() : "";
  if (slug) {
    return `/_sites/${encodeURIComponent(slug)}`;
  }
  return null;
}

export function buildClientPreviewUrl(reviewToken: string): string {
  return `/edit/${encodeURIComponent(reviewToken.trim())}/preview`;
}
