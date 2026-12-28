// Shared tenant-site data loading for the _sites renderer (home + service pages).

import { createClient } from "@supabase/supabase-js";
import {
  extractTenantSectionContext,
  getTemplate,
  resolveSections,
} from "@/lib/waas/templates/registry";
import { resolveEffectiveSelectedTemplateSlug } from "@/lib/waas/templates/site-template-db";
import type {
  ResolvedTenant,
  BrandConfig,
  TenantSiteConfig,
  SectionConfig,
} from "@/lib/waas/templates/types";

export async function getTenantPage(slug: string): Promise<{
  tenant: ResolvedTenant;
  sections: SectionConfig[];
  siteConfig: TenantSiteConfig | null;
} | null> {
  const client = createClient(
    process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL!,
    process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY!,
  );

  // Fetch tenant
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: tenantRow, error } = await (client as any)
    .from("tenants")
    .select(
      `
      id, slug, subdomain, domain, brand_config, package_tier, status,
      target_industry, target_location, legal_name, primary_trade,
      usp, calendly_url, financing_enabled, source_audit_id
    `,
    )
    .eq("slug", slug)
    .single();

  if (error || !tenantRow) return null;

  // Fetch site config (template + section overrides)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: siteConfigRow } = await (client as any)
    .from("tenant_site_config")
    .select("*, site_templates(slug)")
    .eq("tenant_id", tenantRow.id)
    .single();

  const row = tenantRow as Record<string, unknown>;

  const tenant: ResolvedTenant = {
    id: row.id as string,
    slug: row.slug as string,
    subdomain: row.subdomain as string,
    domain: row.domain as string | null,
    brand_config: row.brand_config as BrandConfig,
    package_tier: row.package_tier as string,
    status: row.status as string,
    target_industry: row.target_industry as string | null,
    target_location: row.target_location as string | null,
    legal_name: row.legal_name as string | null,
    primary_trade: row.primary_trade as string | null,
    usp: row.usp as string | null,
    calendly_url: row.calendly_url as string | null,
    financing_enabled: (row.financing_enabled as boolean) ?? false,
    source_audit_id: row.source_audit_id as string | null,
  };

  // Resolve which template to use (prefers explicit registered client
  // selection over linked row, then brand_config, then "modern").
  const configRow = siteConfigRow as
    (TenantSiteConfig & { site_templates?: { slug: string } }) | null;
  const templateSlug =
    resolveEffectiveSelectedTemplateSlug({
      linkedSlug: configRow?.site_templates?.slug ?? null,
      clientSelectedSlug: configRow?.client_selected_template_slug ?? null,
      brandConfig: tenant.brand_config,
    }) ?? "modern";
  const template = getTemplate(templateSlug);

  // Merge tenant section overrides onto template defaults and apply entered
  // tenant hours/service area context so entered values win over defaults.
  const tenantOverrides: SectionConfig[] =
    configRow?.active_sections_json ?? [];
  const tenantContext = extractTenantSectionContext(tenant);
  const sections = resolveSections(
    template.default_layout_json,
    tenantOverrides,
    tenantContext,
  );

  return { tenant, sections, siteConfig: configRow };
}

export function buildCanonicalUrl(tenant: ResolvedTenant): string {
  if (tenant.domain) {
    return `https://${tenant.domain}`;
  }
  // Same host rules as the tenant sitemap, so canonicals and sitemap URLs agree.
  if (tenant.subdomain) {
    return `https://${tenant.subdomain}.rankedceo.com`;
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://rankedceo.com";
  return `${appUrl}/sites/${tenant.slug}`;
}
