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

function safeRevalidatePath(path: string, type?: "layout" | "page"): void {
  try {
    revalidatePath(path, type);
  } catch {
    // Best-effort cache invalidation: outside a Next.js request/action context
    // (e.g. unit tests or background jobs), Next.js throws missing-store errors.
  }
}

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
      // Schema-compatible lookup: `default_layout_json` is absent on the
      // consolidated schema (migration 008), so fall back to selecting `id`
      // only when that column is unavailable. Two statically-typed `.select()`
      // calls avoid postgrest-js ParserError on dynamic select strings.
      type SiteTemplateLookupRow = {
        id?: unknown;
        default_layout_json?: unknown;
      };
      let template: SiteTemplateLookupRow | null = null;
      let tplError: { message?: string } | null = null;

      if (defaultSections.length > 0) {
        const res = await supabase
          .from("site_templates")
          .select("id")
          .eq("slug", templateSlug)
          .maybeSingle();
        template = res.data as unknown as SiteTemplateLookupRow | null;
        tplError = res.error;
      } else {
        const res = await supabase
          .from("site_templates")
          .select("id, default_layout_json")
          .eq("slug", templateSlug)
          .maybeSingle();
        template = res.data as unknown as SiteTemplateLookupRow | null;
        tplError = res.error;

        if (tplError && /default_layout_json/i.test(tplError.message ?? "")) {
          const retry = await supabase
            .from("site_templates")
            .select("id")
            .eq("slug", templateSlug)
            .maybeSingle();
          template = retry.data as unknown as SiteTemplateLookupRow | null;
          tplError = retry.error;
        }
      }

      if (!tplError && template && typeof template.id === "string") {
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

    safeRevalidatePath(`/admin/dashboard/${tenantId}`);
    safeRevalidatePath("/_sites", "layout");
    safeRevalidatePath("/edit", "layout");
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
