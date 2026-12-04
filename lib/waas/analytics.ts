// =============================================================================
// Per-tenant analytics IDs (B7): GA4 measurement ID + GTM container ID.
// Stored in tenants.brand_config.analytics (JSON, no migration). Nothing is
// rendered unless a valid ID is set. IDs are validated before they are saved
// and again before rendering, so raw input never reaches a script.
// =============================================================================

export const GA4_ID_PATTERN = /^G-[A-Z0-9]{4,12}$/;
export const GTM_ID_PATTERN = /^GTM-[A-Z0-9]{4,10}$/;

export interface TenantAnalytics {
  ga4_measurement_id: string | null;
  gtm_container_id: string | null;
}

export type IdResult =
  | { ok: true; value: string | null }
  | { ok: false; error: string };

function normalize(raw: unknown): string {
  return typeof raw === "string" ? raw.trim().toUpperCase() : "";
}

/** Empty input clears the ID (ok, null). Otherwise it must match strictly. */
export function validateGa4Id(raw: unknown): IdResult {
  const v = normalize(raw);
  if (!v) return { ok: true, value: null };
  if (!GA4_ID_PATTERN.test(v))
    return {
      ok: false,
      error:
        "GA4 measurement ID must look like G-XXXXXXXXXX (letters and digits only).",
    };
  return { ok: true, value: v };
}

export function validateGtmId(raw: unknown): IdResult {
  const v = normalize(raw);
  if (!v) return { ok: true, value: null };
  if (!GTM_ID_PATTERN.test(v))
    return {
      ok: false,
      error:
        "GTM container ID must look like GTM-XXXXXX (letters and digits only).",
    };
  return { ok: true, value: v };
}

/** Read IDs from a brand_config; anything invalid is dropped (fail closed). */
export function resolveTenantAnalytics(brandConfig: unknown): TenantAnalytics {
  const a =
    brandConfig && typeof brandConfig === "object"
      ? (brandConfig as Record<string, unknown>).analytics
      : null;
  const rec = a && typeof a === "object" ? (a as Record<string, unknown>) : {};
  const ga4 = validateGa4Id(rec.ga4_measurement_id);
  const gtm = validateGtmId(rec.gtm_container_id);
  return {
    ga4_measurement_id: ga4.ok ? ga4.value : null,
    gtm_container_id: gtm.ok ? gtm.value : null,
  };
}

export function buildGa4InitScript(id: string): string {
  // id is re-validated; JSON.stringify gives a safe JS string literal.
  if (!GA4_ID_PATTERN.test(id)) return "";
  return `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(id)});`;
}

export function buildGtmScript(id: string): string {
  if (!GTM_ID_PATTERN.test(id)) return "";
  return `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s);j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(id)});`;
}

export function gtmNoscriptSrc(id: string): string | null {
  return GTM_ID_PATTERN.test(id)
    ? `https://www.googletagmanager.com/ns.html?id=${encodeURIComponent(id)}`
    : null;
}
