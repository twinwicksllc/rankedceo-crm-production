import { notFound } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { SectionRenderer } from "@/components/waas/SectionRenderer";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { isPlatformAdmin } from "@/lib/auth/admin";
import { canViewPreview } from "@/lib/waas/preview-access";
import {
  applyTenantContextToSections,
  extractTenantSectionContext,
  getTemplate,
  resolveSections,
} from "@/lib/waas/templates/registry";
import type {
  ResolvedTenant,
  BrandConfig,
  TenantSiteConfig,
  SectionConfig,
} from "@/lib/waas/templates/types";

async function getPreviewPage(
  tenantId: string,
  templateSlug?: string,
): Promise<{
  tenant: ResolvedTenant;
  sections: SectionConfig[];
  siteConfig: TenantSiteConfig | null;
} | null> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  const client = createClient(url, key);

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
    .eq("id", tenantId)
    .single();

  if (error || !tenantRow) return null;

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

  const configRow = siteConfigRow as
    (TenantSiteConfig & { site_templates?: { slug: string } }) | null;
  const resolvedTemplateSlug =
    templateSlug?.trim() || configRow?.site_templates?.slug || "modern";
  const template = getTemplate(resolvedTemplateSlug);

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

async function getVariantSections(
  tenantId: string,
  variantIndex: number,
): Promise<SectionConfig[] | null> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  const client = createClient(url, key);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client as any)
    .from("tenant_site_variants")
    .select("sections_json")
    .eq("tenant_id", tenantId)
    .eq("variant_index", variantIndex)
    .single();

  if (error || !data) return null;

  const sections = (data as { sections_json?: unknown[] }).sections_json;
  if (!Array.isArray(sections)) return null;
  return sections as SectionConfig[];
}

// Initiative 12: preview a single stored regeneration ("generation") by its
// row id, so the client portal's side-by-side comparison view can render
// each generation (baseline + every regen) in its own iframe.
async function getRegenerationSections(
  tenantId: string,
  generationId: string,
): Promise<SectionConfig[] | null> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  const client = createClient(url, key);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (client as any)
    .from("tenant_variant_regenerations")
    .select("sections_json")
    .eq("tenant_id", tenantId)
    .eq("id", generationId)
    .single();

  if (error || !data) return null;

  const sections = (data as { sections_json?: unknown[] }).sections_json;
  if (!Array.isArray(sections)) return null;
  return sections as SectionConfig[];
}

export default async function PreviewTenantPage({
  params,
  searchParams,
}: {
  params: Promise<{ tenantId: string }>;
  searchParams?: Promise<{ template?: string; variant?: string; generation?: string; token?: string }>;
}) {
  const { tenantId } = await params;
  const resolvedSearchParams = await searchParams;
  const result = await getPreviewPage(tenantId, resolvedSearchParams?.template);
  if (!result) notFound();

  // Funnel (F7): never render a tenant from a bare tenant ID. A request needs
  // the tenant's own review token (?token=) or a platform-admin session.
  const tenantToken =
    (result.siteConfig as { client_review_token?: string | null } | null)
      ?.client_review_token ?? null;
  let isAdmin = false;
  if (
    !canViewPreview({
      isAdmin: false,
      tokenParam: resolvedSearchParams?.token,
      tenantToken,
    })
  ) {
    try {
      const authClient = await createServerSupabase();
      const {
        data: { user },
      } = await authClient.auth.getUser();
      isAdmin = await isPlatformAdmin(authClient, user);
    } catch {
      isAdmin = false;
    }
    if (!canViewPreview({ isAdmin, tokenParam: null, tenantToken: null })) {
      notFound();
    }
  }

  const tenantContext = extractTenantSectionContext(result.tenant);
  let sections = result.sections;
  const variantIndex = Number(resolvedSearchParams?.variant ?? "");
  if (
    Number.isInteger(variantIndex) &&
    variantIndex >= 1 &&
    variantIndex <= 3
  ) {
    const variantSections = await getVariantSections(
      tenantId,
      variantIndex,
    );
    if (variantSections && variantSections.length > 0) {
      sections = applyTenantContextToSections(variantSections, tenantContext);
    }
  }

  const generationId = resolvedSearchParams?.generation?.trim();
  if (generationId) {
    const generationSections = await getRegenerationSections(
      tenantId,
      generationId,
    );
    if (generationSections && generationSections.length > 0) {
      sections = applyTenantContextToSections(
        generationSections,
        tenantContext,
      );
    }
  }

  return (
    <SectionRenderer
      tenant={result.tenant}
      sections={sections}
      siteConfig={result.siteConfig}
      previewMode
    />
  );
}

export const revalidate = 30;
