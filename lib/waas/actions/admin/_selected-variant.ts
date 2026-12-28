// RankedCEO WaaS — Selected variant lookup for deploy (no 'use server' — helper).
//
// Split out of deploy.ts so the selected-variant query and ID backfill can be
// unit tested directly while the public `deploySite` server action stays
// guarded by `adminGuard()` and `getReviewHold()`.

import { assignMissingIds } from "@/lib/waas/sections/section-ids";
import type { SectionConfig } from "@/lib/waas/templates/types";
import type { getAdminClient } from "./_shared";

export async function loadSelectedVariantSectionsForDeploy(
  supabase: ReturnType<typeof getAdminClient>,
  tenantId: string,
): Promise<SectionConfig[] | null> {
  const { data: selectedVariant, error: variantError } = await supabase
    .from("tenant_site_variants")
    .select("variant_index, sections_json")
    .eq("tenant_id", tenantId)
    .eq("status", "selected")
    .order("updated_at", { ascending: false })
    .order("variant_index", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (
    !variantError &&
    selectedVariant &&
    Array.isArray(
      (selectedVariant as { sections_json?: unknown[] }).sections_json,
    )
  ) {
    // Variants not yet backfilled have no ids; add them before they go live.
    return assignMissingIds(
      (selectedVariant as { sections_json: SectionConfig[] }).sections_json,
    );
  }
  return null;
}
