// RankedCEO WaaS — Variant generation helper (no 'use server' — internal).
//
// Split out of lifecycle.ts (matching _apply-template.ts) so the core template
// resolution and variant-generation DB flow can be unit tested directly while
// the public `generateAndStoreSiteVariants` server action stays guarded by
// `adminGuard()`.

import { revalidatePath } from "next/cache";
import type { WaasTenant } from "@/lib/waas/types";
import { generateSiteVariants } from "@/lib/waas/services/generate-site-content";
import { resolveEffectiveSelectedTemplateSlug } from "@/lib/waas/templates/site-template-db";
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
  site_templates?:
    | { slug?: string | null }
    | Array<{ slug?: string | null }>
    | null;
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

    // Resolve the tenant's current template selection from tenant_site_config
    // (preferring an explicitly applied/selected template over stale
    // onboarding brand_config.selected_template_slug).
    let siteConfig: SiteConfigTemplateRow | null = null;
    let siteConfigError: { message?: string } | null = null;
    {
      const initial = await supabase
        .from("tenant_site_config")
        .select("client_selected_template_slug, site_templates(slug)")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      // Cast through unknown so both the primary query and the schema-gap
      // fallback query share one optional-column row shape.
      siteConfig = initial.data as unknown as SiteConfigTemplateRow | null;
      siteConfigError = initial.error;
    }
    if (
      siteConfigError &&
      /client_selected_template_slug/i.test(siteConfigError.message ?? "")
    ) {
      const retry = await supabase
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

    const variants = await generateSiteVariants(
      tenant as WaasTenant,
      notes,
      selectedTemplateSlug,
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
