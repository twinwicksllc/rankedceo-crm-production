// =============================================================================
// Reserved *.rankedceo.com subdomains
//
// Single source of truth for hostnames that belong to the platform itself and
// must never be treated as a WaaS tenant. Used by middleware.ts (to skip the
// tenant lookup) and by the tenant API routes (to refuse assigning one of these
// names to a tenant). Pure module: safe in the Edge runtime and in tests.
// =============================================================================

/** Industry landing hosts (smile.rankedceo.com, hvac.rankedceo.com, ...). */
export const INDUSTRY_SUBDOMAINS = [
  "smile",
  "hvac",
  "plumbing",
  "electrical",
] as const;

/** Host that serves the website-builder portal (waas.rankedceo.com). */
export const WAAS_PORTAL_SUBDOMAIN = "waas";

export const RESERVED_SUBDOMAINS: ReadonlySet<string> = new Set([
  ...INDUSTRY_SUBDOMAINS,
  "crm",
  "audit", // audit tool (audit.rankedceo.com)
  WAAS_PORTAL_SUBDOMAIN, // website-builder portal (waas.rankedceo.com)
  "www",
  "api",
  "admin",
  "app",
  "mail",
  "smtp",
  "ftp",
  "staging",
  "dev",
  "preview",
]);

/**
 * True when `name` (a bare subdomain label such as "waas", or a full host such
 * as "waas.rankedceo.com") would collide with a platform host.
 */
export function isReservedSubdomainName(name: string | null | undefined): boolean {
  if (!name) return false;
  const label = name.trim().toLowerCase().split(".")[0];
  return RESERVED_SUBDOMAINS.has(label);
}
