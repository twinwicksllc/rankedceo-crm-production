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
}): string | null {
  const token =
    typeof input.reviewToken === "string" ? input.reviewToken.trim() : "";
  if (token) {
    return `/edit/${encodeURIComponent(token)}/preview`;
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
