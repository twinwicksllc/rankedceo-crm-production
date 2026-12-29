// RankedCEO WaaS — Variant generation helper (no 'use server' — internal).
//
// Split out of lifecycle.ts (matching _apply-template.ts) so the core template
// resolution and variant-generation DB flow can be unit tested directly while
// the public `generateAndStoreSiteVariants` server action stays guarded by
// `adminGuard()`.

import { revalidatePath } from "next/cache";
import type { WaasTenant } from "@/lib/waas/types";
import {
  extractBentoConfigFromSections,
  generateSiteVariants,
  type ExistingVariantInput,
} from "@/lib/waas/services/generate-site-content";
import { resolveEffectiveSelectedTemplateSlug } from "@/lib/waas/templates/site-template-db";
import type { SectionConfig } from "@/lib/waas/templates/types";
import { getAdminClient, isMissingSchemaTable } from "./_shared";
import type { ActionResult } from "./_shared";

interface GenerateVariantsDeps {
  saveSnapshot?: (
    tenantId: string,
    variantIndex: number,
    summary: string,
  ) => Promise<void>;
}

interface SiteConfigTemplateRow {
  client_selected_template_slug?: string | null;
  active_sections_json?: SectionConfig[] | null;
  site_templates?:
    | { slug?: string | null }
    | Array<{ slug?: string | null }>
    | null;
}

/**
 * Combine stored sections from `tenant_site_config.active_sections_json`
 * (primary source) and the tenant's currently selected variant in
 * `tenant_site_variants` (fallback for in-progress client-editor Bento edits)
 * into the `existing` input accepted by `generateSiteVariants`.
 */
export function buildExistingVariantInput(
  activeSections: SectionConfig[] | null | undefined,
  selectedVariantSections?: SectionConfig[] | null,
): ExistingVariantInput {
  const active =
    Array.isArray(activeSections) && activeSections.length > 0
      ? activeSections
      : null;
  const selected =
    Array.isArray(selectedVariantSections) &&
    selectedVariantSections.length > 0
      ? selectedVariantSections
      : null;

  if (!active && !selected) return undefined;
  if (active && !selected) return active;
  if (!active && selected) return selected;

  const activeBento = extractBentoConfigFromSections(active);
  if (!activeBento) return selected;
  return {
    existingBentoConfig: activeBento,
    existingSections: selected,
  };
}

function safeRevalidatePath(path: string, type?: "layout" | "page"): void {
  try {
    revalidatePath(path, type);
  } catch {
    // Best-effort cache invalidation: outside a Next.js request/action context
    // (e.g. unit tests or background jobs), Next.js throws missing-store errors.
  }
}

export async function generateAndStoreSiteVariantsUnguarded(
  tenantId: string,
  notes?: string,
  deps?: GenerateVariantsDeps,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();
    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .single();
    if (tenantError || !tenant)
      return {
        success: false,
        error: tenantError?.message ?? "Tenant not found",
      };

    // Resolve the tenant's current template selection and stored sections from
    // tenant_site_config (preferring an explicitly applied/selected template
    // over stale onboarding brand_config.selected_template_slug).
    let siteConfig: SiteConfigTemplateRow | null = null;
    let siteConfigError: { message?: string } | null = null;
    {
      const initial = await supabase
        .from("tenant_site_config")
        .select(
          "client_selected_template_slug, active_sections_json, site_templates(slug)",
        )
        .eq("tenant_id", tenantId)
        .maybeSingle();
      // Cast through unknown so both the primary query and the schema-gap
      // fallback query share one optional-column row shape.
      siteConfig = initial.data as unknown as SiteConfigTemplateRow | null;
      siteConfigError = initial.error;
    }
    let hasClientSlugColumn = true;
    if (
      siteConfigError &&
      /client_selected_template_slug/i.test(siteConfigError.message ?? "")
    ) {
      hasClientSlugColumn = false;
      const retry = await supabase
        .from("tenant_site_config")
        .select("active_sections_json, site_templates(slug)")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      siteConfig = retry.data as unknown as SiteConfigTemplateRow | null;
      siteConfigError = retry.error;
    }
    if (
      siteConfigError &&
      /active_sections_json/i.test(siteConfigError.message ?? "")
    ) {
      const retry = hasClientSlugColumn
        ? await supabase
            .from("tenant_site_config")
            .select("client_selected_template_slug, site_templates(slug)")
            .eq("tenant_id", tenantId)
            .maybeSingle()
        : await supabase
            .from("tenant_site_config")
            .select("site_templates(slug)")
            .eq("tenant_id", tenantId)
            .maybeSingle();
      siteConfig = retry.data as unknown as SiteConfigTemplateRow | null;
      siteConfigError = retry.error;
    }

    const configRow = siteConfigError ? null : siteConfig;
    const linkedSlug = Array.isArray(configRow?.site_templates)
      ? (configRow.site_templates[0]?.slug ?? null)
      : (configRow?.site_templates?.slug ?? null);
    const selectedTemplateSlug = resolveEffectiveSelectedTemplateSlug({
      linkedSlug,
      clientSelectedSlug: configRow?.client_selected_template_slug ?? null,
      brandConfig: (tenant as WaasTenant).brand_config,
    });

    const activeSections: SectionConfig[] | null = Array.isArray(
      configRow?.active_sections_json,
    )
      ? configRow.active_sections_json
      : null;

    // Also inspect the currently selected variant (best-effort) so tenant
    // Bento edits saved in the client editor survive regeneration even when
    // active_sections_json has not yet been synced with those fields.
    let selectedVariantSections: SectionConfig[] | null = null;
    {
      const { data: selectedVariantRow, error: selectedVariantError } =
        await supabase
          .from("tenant_site_variants")
          .select("sections_json")
          .eq("tenant_id", tenantId)
          .eq("status", "selected")
          .order("updated_at", { ascending: false })
          .order("variant_index", { ascending: true })
          .limit(1)
          .maybeSingle();
      if (!selectedVariantError && selectedVariantRow) {
        const rawSections = (
          selectedVariantRow as unknown as { sections_json?: unknown }
        ).sections_json;
        if (Array.isArray(rawSections)) {
          selectedVariantSections = rawSections as SectionConfig[];
        }
      }
    }

    const existingInput = buildExistingVariantInput(
      activeSections,
      selectedVariantSections,
    );

    const variants = await generateSiteVariants(
      tenant as WaasTenant,
      notes,
      selectedTemplateSlug,
      existingInput,
    );
    const now = new Date().toISOString();
    const payload = variants.map((variant) => ({
      tenant_id: tenantId,
      variant_index: variant.variantIndex,
      variant_label: variant.variantLabel,
      variant_rationale: variant.variantRationale,
      template_slug: variant.templateSlug,
      sections_json: variant.sections,
      generation_notes: notes ?? null,
      status: "generated",
      generated_at: now,
      updated_at: now,
    }));
    const { error: upsertError } = await supabase
      .from("tenant_site_variants")
      .upsert(payload, { onConflict: "tenant_id,variant_index" });
    if (upsertError) {
      if (isMissingSchemaTable(upsertError.message)) return { success: true };
      return { success: false, error: upsertError.message };
    }
    if (deps?.saveSnapshot) {
      for (const variant of variants) {
        await deps.saveSnapshot(
          tenantId,
          variant.variantIndex,
          `Snapshot after generating variant ${variant.variantIndex}`,
        );
      }
    }
    safeRevalidatePath(`/admin/dashboard/${tenantId}`);
    safeRevalidatePath(`/review/${tenantId}`);
    safeRevalidatePath(`/_preview/${tenantId}`);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}
