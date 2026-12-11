// RankedCEO WaaS — applyTemplate implementation (no 'use server' — helper).
//
// Split out of site-settings.ts so the token-authorized client review flow
// (client-review.ts) can apply a template without an admin session, while the
// public `applyTemplate` server action stays platform-admin guarded.

import { revalidatePath } from "next/cache";
import { getAdminClient } from "./_shared";
import type { ActionResult } from "./_shared";
import { saveTenantSiteVersion } from "./_versioning";

export async function applyTemplateUnguarded(
  tenantId: string,
  templateSlug: string,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();
    const { data: template, error: tplError } = await supabase
      .from("site_templates")
      .select("id, default_layout_json")
      .eq("slug", templateSlug)
      .single();
    if (tplError || !template) {
      const { error: upsertError } = await supabase
        .from("tenant_site_config")
        .upsert(
          {
            tenant_id: tenantId,
            template_id: null,
            active_sections_json: [],
            updated_at: new Date().toISOString(),
          },
          { onConflict: "tenant_id" },
        );
      if (upsertError) throw new Error(upsertError.message);
    } else {
      const { error: upsertError } = await supabase
        .from("tenant_site_config")
        .upsert(
          {
            tenant_id: tenantId,
            template_id: template.id,
            active_sections_json: [],
            updated_at: new Date().toISOString(),
          },
          { onConflict: "tenant_id" },
        );
      if (upsertError) throw new Error(upsertError.message);
    }
    revalidatePath(`/admin/dashboard/${tenantId}`);
    revalidatePath("/_sites", "layout");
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
