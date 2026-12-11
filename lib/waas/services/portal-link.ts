// =============================================================================
// Portal link for outgoing mail
//
// Every email that links a customer to the client portal goes through here, so
// the link is always the tokened waas-host URL from getPortalUrl and never a
// bare /edit path or a crm-host URL.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { getPortalBaseUrl, getPortalUrl } from "@/lib/waas/portal-url";

/**
 * Portal URL for a tenant, optionally on a tab. Falls back to the bare portal
 * host (a working landing page, never a 404) when the tenant has no real
 * review token or the lookup fails.
 */
export async function getTenantPortalUrl(
  tenantId: string,
  client: SupabaseClient,
  tab?: string,
): Promise<string> {
  try {
    const { data } = await client
      .from("tenant_site_config")
      .select("client_review_token")
      .eq("tenant_id", tenantId)
      .maybeSingle();
    const url = getPortalUrl(data?.client_review_token ?? null, tab);
    if (url) return url;
  } catch (err) {
    console.error(`[portal-link] token lookup failed for tenant ${tenantId}:`, err);
  }
  return getPortalBaseUrl();
}
