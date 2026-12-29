// =============================================================================
// app/edit/[reviewToken]/preview/page.tsx
// Preview renderer for the client editor iframe.
// Resolves the review token, loads the selected variant, renders the site.
// =============================================================================

import { notFound } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { SectionRenderer } from "@/components/waas/SectionRenderer";
import { ThemeProvider } from "@/components/waas/ThemeProvider";
import { SiteHeader } from "@/components/waas/SiteHeader";
import { SiteFooter } from "@/components/waas/SiteFooter";
import {
  applyTenantContextToSections,
  extractTenantSectionContext,
  getTemplate,
  resolveSections,
} from "@/lib/waas/templates/registry";
import { parsePreviewVariantParam } from "@/lib/waas/templates/preview-url";
import { resolveEffectiveSelectedTemplateSlug } from "@/lib/waas/templates/site-template-db";
import { resolveClientEditSession } from "@/lib/waas/client-edit/edit-session";
import type {
  ResolvedTenant,
  BrandConfig,
  TenantSiteConfig,
  SectionConfig,
} from "@/lib/waas/templates/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface PreviewProps {
  params: Promise<{ reviewToken: string }>;
  searchParams?: Promise<{
    source?: string | string[];
    variant?: string | string[];
  }>;
}

// ---------------------------------------------------------------------------
// Fetch tenant row + site config + variant sections (if any).
// All reads use service-role key; we only return data after the review token
// validates in resolveClientEditSession.
// ---------------------------------------------------------------------------

async function loadPreviewData(session: {
  tenantId: string;
  selectedVariantIndex: number | null;
  selectedTemplateSlug: string | null;
  source?: "active" | "variant";
  requestedVariantIndex?: number | null;
}): Promise<{
  tenant: ResolvedTenant;
  sections: SectionConfig[];
  siteConfig: TenantSiteConfig | null;
} | null> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: tenantRow } = await (supabase as any)
    .from("tenants")
    .select(
      `
      id, slug, subdomain, domain, brand_config, package_tier, status,
      target_industry, target_location, legal_name, primary_trade,
      usp, calendly_url, financing_enabled, source_audit_id
    `,
    )
    .eq("id", session.tenantId)
    .single();

  if (!tenantRow) return null;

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

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data: siteConfigRow } = await (supabase as any)
    .from("tenant_site_config")
    .select("*, site_templates(slug)")
    .eq("tenant_id", session.tenantId)
    .single();

  const configRow = siteConfigRow as
    (TenantSiteConfig & { site_templates?: { slug: string } }) | null;

  const templateSlug =
    resolveEffectiveSelectedTemplateSlug({
      linkedSlug: configRow?.site_templates?.slug ?? null,
      clientSelectedSlug:
        session.source === "active"
          ? (configRow?.client_selected_template_slug ??
              session.selectedTemplateSlug ??
              null)
          : (session.selectedTemplateSlug ??
              configRow?.client_selected_template_slug ??
              null),
      brandConfig: tenant.brand_config,
    }) ?? "modern";
  const template = getTemplate(templateSlug);
  const tenantContext = extractTenantSectionContext(tenant);

  // Admin preview passes `?source=active` so it reads the effective active
  // configuration (`tenant_site_config.active_sections_json`, matching the live
  // renderer in `lib/waas/site-data.ts`). Admin AI Variants panel passes
  // `?variant=<index>` to preview a specific generated variant. Client editor
  // preview defaults to the selected variant's `sections_json` so in-progress
  // variant edits render live.
  if (session.requestedVariantIndex != null && session.source !== "active") {
    const { data: requestedVariantRow, error: requestedVariantError } =
      await supabase
        .from("tenant_site_variants")
        .select("sections_json, template_slug")
        .eq("tenant_id", session.tenantId)
        .eq("variant_index", session.requestedVariantIndex)
        .maybeSingle();

    if (requestedVariantError || !requestedVariantRow) {
      return null;
    }

    const rowData = requestedVariantRow as {
      sections_json?: unknown;
      template_slug?: string | null;
    };

    if (
      Array.isArray(rowData.sections_json) &&
      rowData.sections_json.length > 0
    ) {
      return {
        tenant,
        sections: applyTenantContextToSections(
          rowData.sections_json as SectionConfig[],
          tenantContext,
        ),
        siteConfig: configRow,
      };
    }

    // Requested variant exists but has empty sections: render that variant's
    // template defaults directly without the active variant's overrides and
    // without falling through to the client-selected variant.
    const variantTemplateSlug =
      typeof rowData.template_slug === "string" && rowData.template_slug.trim()
        ? rowData.template_slug.trim()
        : templateSlug;
    const variantTemplate = getTemplate(variantTemplateSlug);
    return {
      tenant,
      sections: resolveSections(
        variantTemplate.default_layout_json,
        [],
        tenantContext,
      ),
      siteConfig: configRow,
    };
  }

  let sections: SectionConfig[] | null = null;
  const activeOverrides: SectionConfig[] = Array.isArray(
    configRow?.active_sections_json,
  )
    ? configRow.active_sections_json
    : [];

  if (
    session.source === "active" &&
    (activeOverrides.length > 0 || Boolean(configRow?.template_id))
  ) {
    sections = resolveSections(
      template.default_layout_json,
      activeOverrides,
      tenantContext,
    );
  }

  if (!sections && session.selectedVariantIndex != null) {
    const { data: variantRow } = await supabase
      .from("tenant_site_variants")
      .select("sections_json")
      .eq("tenant_id", session.tenantId)
      .eq("variant_index", session.selectedVariantIndex)
      .single();

    const variantSections = (variantRow as { sections_json?: unknown } | null)
      ?.sections_json;
    if (Array.isArray(variantSections) && variantSections.length > 0) {
      sections = applyTenantContextToSections(
        variantSections as SectionConfig[],
        tenantContext,
      );
    }
  } else if (!sections) {
    const { data: selectedVariantRow } = await supabase
      .from("tenant_site_variants")
      .select("sections_json")
      .eq("tenant_id", session.tenantId)
      .eq("status", "selected")
      .order("updated_at", { ascending: false })
      .order("variant_index", { ascending: true })
      .limit(1)
      .maybeSingle();

    const variantSections = (
      selectedVariantRow as { sections_json?: unknown } | null
    )?.sections_json;
    if (Array.isArray(variantSections) && variantSections.length > 0) {
      sections = applyTenantContextToSections(
        variantSections as SectionConfig[],
        tenantContext,
      );
    }
  }

  if (!sections) {
    sections = resolveSections(
      template.default_layout_json,
      activeOverrides,
      tenantContext,
    );
  }

  return { tenant, sections, siteConfig: configRow };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function ClientEditorPreviewPage({
  params,
  searchParams,
}: PreviewProps) {
  const { reviewToken } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : undefined;
  const source =
    resolvedSearchParams?.source === "active" ? "active" : "variant";
  const requestedVariantIndex = parsePreviewVariantParam(
    resolvedSearchParams?.variant,
  );

  const sessionResult = await resolveClientEditSession(reviewToken);
  if (!sessionResult.ok) notFound();

  const data = await loadPreviewData({
    tenantId: sessionResult.session.tenantId,
    selectedVariantIndex: sessionResult.session.selectedVariantIndex,
    selectedTemplateSlug: sessionResult.session.selectedTemplateSlug,
    source,
    requestedVariantIndex,
  });
  if (!data) notFound();

  return (
    <div
      className="min-h-screen flex flex-col font-brand-body"
      style={{
        backgroundColor: "var(--brand-background)",
        color: "var(--brand-text)",
      }}
    >
      <ThemeProvider
        brandConfig={data.tenant.brand_config}
        customCss={data.siteConfig?.custom_css}
      />
      <SiteHeader tenant={data.tenant} />
      <div className="flex-1">
        <SectionRenderer
          tenant={data.tenant}
          sections={data.sections}
          siteConfig={data.siteConfig}
          previewMode
        />
      </div>
      <SiteFooter tenant={data.tenant} />
    </div>
  );
}
