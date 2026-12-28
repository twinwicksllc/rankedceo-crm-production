// RankedCEO WaaS — applyTemplate implementation (no 'use server' — helper).
//
// Split out of site-settings.ts so the token-authorized client review flow
// (client-review.ts) can apply a template without an admin session, while the
// public `applyTemplate` server action stays platform-admin guarded.

import { revalidatePath } from "next/cache";
import { assignMissingIds } from "@/lib/waas/sections/section-ids";
import { findTemplateBySlug } from "@/lib/waas/templates/registry";
import {
  ensureSiteTemplateRecord,
  upsertTenantSiteConfigWithFallback,
} from "@/lib/waas/templates/site-template-db";
import type { SectionConfig } from "@/lib/waas/templates/types";
import { getAdminClient } from "./_shared";
import type { ActionResult } from "./_shared";
import { saveTenantSiteVersion } from "./_versioning";

export async function applyTemplateUnguarded(
  tenantId: string,
  templateSlug: string,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();
    const now = new Date().toISOString();
    const registryTemplate = findTemplateBySlug(templateSlug);
    const ensuredRecord = await ensureSiteTemplateRecord(
      supabase,
      templateSlug,
    );

    let templateId: string | null = ensuredRecord?.id ?? null;
    let defaultSections: SectionConfig[] = registryTemplate
      ? assignMissingIds(
          registryTemplate.default_layout_json.map((s, i) => ({
            ...s,
            order: i + 1,
            config: { ...s.config },
            content: s.content ? { ...s.content } : undefined,
          })),
        )
      : [];

    if (!templateId) {
      const { data: template } = await supabase
        .from("site_templates")
        .select("id, default_layout_json")
        .eq("slug", templateSlug)
        .maybeSingle();
      if (template && typeof template.id === "string") {
        templateId = template.id;
        if (
          defaultSections.length === 0 &&
          Array.isArray(template.default_layout_json)
        ) {
          defaultSections = assignMissingIds(
            template.default_layout_json as SectionConfig[],
          );
        }
      }
    }

    const configPayload: Record<string, unknown> = {
      tenant_id: tenantId,
      template_id: templateId,
      active_sections_json: defaultSections,
      client_selected_template_slug: registryTemplate?.slug ?? templateSlug,
      updated_at: now,
    };

    const { error: upsertError } = await upsertTenantSiteConfigWithFallback(
      supabase,
      configPayload,
    );
    if (upsertError) throw new Error(upsertError.message);

    // Keep the selected variant row aligned so the preview iframe reflects the
    // newly applied template immediately.
    if (defaultSections.length > 0) {
      await supabase
        .from("tenant_site_variants")
        .update({
          template_slug: registryTemplate?.slug ?? templateSlug,
          sections_json: defaultSections,
          updated_at: now,
        })
        .eq("tenant_id", tenantId)
        .eq("status", "selected");
    }

    revalidatePath(`/admin/dashboard/${tenantId}`);
    revalidatePath("/_sites", "layout");
    revalidatePath("/edit", "layout");
    await saveTenantSiteVersion(
      tenantId,
      "template_applied",
      `Applied template ${templateSlug}`,
    );
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}
