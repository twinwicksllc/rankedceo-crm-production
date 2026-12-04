"use server";

import { revalidatePath } from "next/cache";
import {
  canClientEditVariant,
  hashReviewToken,
  resolveClientEditSession,
} from "@/lib/waas/client-edit/edit-session";
import {
  LAYOUT_EVENT_PATH,
  buildLayout,
  idsFromLayoutSnapshot,
  parseLayoutRequest,
} from "@/lib/waas/sections/layout";
import { readAll } from "@/lib/waas/sections/read-all";
import { SECTION_ID_PATTERN } from "@/lib/waas/sections/section-ids";
import type { SectionConfig } from "@/lib/waas/templates/types";
import { getAdminClient } from "./_shared";
import type { ActionResult } from "./_shared";

// =============================================================================
// applyLayoutChange (B4+B3 plan, PR 3)
//
// Applies a whole new layout (order, visibility, added/duplicated/removed
// sections) to one variant. The rules live in lib/waas/sections/layout.ts and
// are enforced here, on the server. The write goes through one Postgres
// function (supabase/migrations/waas/036_apply_variant_layout.sql) so the new
// sections, a snapshot of the old layout and the history event are written in
// one transaction: all three or none.
//
// No UI calls this yet (the Layout tab is PR 4). Until migration 036 is applied
// the call returns a clear error and changes nothing.
// =============================================================================

export interface ApplyLayoutArgs {
  reviewToken: string;
  variantIndex: number;
  /** The whole desired layout, top to bottom. See LayoutEntry. */
  layout: unknown;
}

const SECTION_REF_IN_PATH_RE = new RegExp(
  `sections\\[id=(${SECTION_ID_PATTERN})\\]`,
  "g",
);

export async function applyLayoutChange(
  args: ApplyLayoutArgs,
): Promise<ActionResult<{ sections: SectionConfig[]; changed: boolean }>> {
  const { reviewToken, variantIndex } = args;

  // Same permission gate as updateClientVariantContent.
  const perm = await canClientEditVariant(reviewToken);
  if (!perm.allowed) return { success: false, error: perm.reason };

  if (![1, 2, 3].includes(variantIndex)) {
    return { success: false, error: "Invalid variant." };
  }

  const parsed = parseLayoutRequest(args.layout);
  if (!parsed.ok) return { success: false, error: parsed.error };

  const sessionResult = await resolveClientEditSession(reviewToken);
  if (!sessionResult.ok) {
    return { success: false, error: sessionResult.message };
  }
  const { tenantId } = sessionResult.session;
  const tokenHash = hashReviewToken(reviewToken);

  try {
    const supabase = getAdminClient();

    const { data: variantRow, error: fetchErr } = await supabase
      .from("tenant_site_variants")
      .select("id, sections_json, updated_at")
      .eq("tenant_id", tenantId)
      .eq("variant_index", variantIndex)
      .single();
    if (fetchErr || !variantRow) {
      return { success: false, error: "Variant not found." };
    }
    const variant = variantRow as {
      id: string;
      sections_json: unknown;
      updated_at: string | null;
    };
    const stored = Array.isArray(variant.sections_json)
      ? (variant.sections_json as unknown[])
      : [];

    // Ids that existed before, so a new section never reuses a retired id:
    // ids in this variant's edit paths, and ids in the layout snapshots that
    // earlier layout changes stored in old_value / new_value.
    const retired = new Set<string>();
    const pathEvents = await readAll<{ field_path: string }>((from, to) =>
      supabase
        .from("client_variant_edit_events")
        .select("field_path")
        .eq("tenant_id", tenantId)
        .eq("variant_id", variant.id)
        .like("field_path", "sections[id=%")
        .order("created_at", { ascending: true })
        .range(from, to),
    );
    if (pathEvents.error) {
      return { success: false, error: "Could not check section history." };
    }
    for (const e of pathEvents.rows) {
      for (const m of e.field_path.matchAll(SECTION_REF_IN_PATH_RE)) {
        retired.add(m[1]);
      }
    }
    const layoutEvents = await readAll<{
      old_value: string | null;
      new_value: string | null;
    }>((from, to) =>
      supabase
        .from("client_variant_edit_events")
        .select("old_value, new_value")
        .eq("tenant_id", tenantId)
        .eq("variant_id", variant.id)
        .eq("field_path", LAYOUT_EVENT_PATH)
        .order("created_at", { ascending: true })
        .range(from, to),
    );
    if (layoutEvents.error) {
      return { success: false, error: "Could not check section history." };
    }
    for (const e of layoutEvents.rows) {
      for (const v of [e.old_value, e.new_value]) {
        for (const id of idsFromLayoutSnapshot(v)) retired.add(id);
      }
    }

    const built = buildLayout(stored, parsed.entries, retired);
    if (!built.ok) return { success: false, error: built.error };
    if (!built.changed) {
      return {
        success: true,
        data: { sections: built.sections, changed: false },
      };
    }

    const brief = (list: ReadonlyArray<unknown>) =>
      JSON.stringify(
        (list as SectionConfig[]).map((s) => ({
          id: s.id,
          section: s.section,
          enabled: s.enabled !== false,
        })),
      );

    const now = new Date().toISOString();
    const { data: rpcData, error: rpcErr } = await supabase.rpc(
      "apply_variant_layout",
      {
        p_tenant_id: tenantId,
        p_variant_index: variantIndex,
        p_expected_updated_at: variant.updated_at,
        p_new_sections: built.sections,
        p_new_updated_at: now,
        p_summary: `Layout change: ${built.summary}`,
        p_old_value: brief(stored),
        p_new_value: brief(built.sections),
        p_token_hash: tokenHash,
      },
    );

    if (rpcErr) {
      const missing =
        rpcErr.code === "PGRST202" ||
        /apply_variant_layout/.test(rpcErr.message);
      console.error(
        "[client-edit] applyLayoutChange rpc failed:",
        rpcErr.message,
      );
      return {
        success: false,
        error: missing
          ? "Layout changes are not available yet."
          : "Could not save the layout. Please try again.",
      };
    }
    const status = (rpcData as { status?: string } | null)?.status;
    if (status === "conflict") {
      return {
        success: false,
        error:
          "Your site was updated while you were editing. Please reload and try again.",
      };
    }
    if (status !== "ok") {
      return { success: false, error: "Variant not found." };
    }

    revalidatePath(`/waas/clients/${tenantId}`);
    return { success: true, data: { sections: built.sections, changed: true } };
  } catch (err) {
    return {
      success: false,
      error:
        err instanceof Error ? err.message : "Unexpected error saving layout",
    };
  }
}
