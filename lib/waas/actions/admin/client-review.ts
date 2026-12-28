"use server";
import { revalidatePath } from "next/cache";
import type { SiteVariantRecord } from "@/lib/waas/types";
import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";
import { assignMissingIds } from "@/lib/waas/sections/section-ids";
import { findTemplateBySlug, getTemplate } from "@/lib/waas/templates/registry";
import {
  ensureSiteTemplateRecord,
  upsertTenantSiteConfigWithFallback,
} from "@/lib/waas/templates/site-template-db";
import { getAdminClient, isMissingSchemaTable } from "./_shared";
import type { ActionResult } from "./_shared";
import { CLIENT_REGEN_DEFAULT_QUOTA } from "./_shared";
import {
  saveTenantSiteVersion,
  normalizeLifecycleReason,
} from "./_versioning";
import { applyTemplateUnguarded } from "./_apply-template";
import { AI_LOCKED_MESSAGE, getTenantAiAccess } from "@/lib/waas/ai-access";

function safeRevalidatePath(path: string, type?: "layout" | "page"): void {
  try {
    revalidatePath(path, type);
  } catch {
    // Best-effort cache invalidation: outside a Next.js request/action context
    // (e.g. unit tests or background jobs), Next.js throws missing-store errors.
  }
}

export interface ClientReviewSession {
  tenantId: string;
  slug: string;
  businessName: string;
  selectedTemplateSlug: string | null;
  selectedVariantIndex: number | null;
  reviewToken: string;
  feedback: ClientVariantFeedback;
  mix: ClientVariantMix;
  versions: ClientReviewVersion[];
  variants: ClientReviewVariant[];
}

export interface ClientReviewVariant {
  variantIndex: number;
  label: string;
  rationale: string | null;
  templateSlug: string;
  status: SiteVariantRecord["status"];
}

export interface ClientVariantFeedback {
  tone: string | null;
  ctaIntensity: string | null;
  layoutPreference: string | null;
  notes: string | null;
  submittedAt: string | null;
}

export interface ClientVariantMix {
  sourceTemplates: string[];
  submittedAt: string | null;
}

export interface ClientReviewVersion {
  id: string;
  changeSource: string;
  summary: string | null;
  templateSlug: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Initiative 12: client-facing variant regeneration + side-by-side compare
// ---------------------------------------------------------------------------
// NOTE: CLIENT_REGEN_DEFAULT_QUOTA lives in ./_shared and is re-exported from
// ./index (the barrel) instead of from here, since this file's "use server"
// directive only allows exporting async functions, not plain consts.

export interface ClientVariantGeneration {
  id: string;
  generationIndex: number;
  templateSlug: string;
  sections: SectionConfig[];
  clientNote: string | null;
  isSelected: boolean;
  createdAt: string;
  /** True for generationIndex 0 — the snapshot taken before any regen request. */
  isBaseline: boolean;
}

export interface ClientVariantRegenState {
  generations: ClientVariantGeneration[];
  regenCount: number;
  regenQuota: number;
  regensRemaining: number;
}

export async function getClientReviewSession(
  reviewKey: string,
): Promise<ActionResult<ClientReviewSession>> {
  try {
    const supabase = getAdminClient();

    // A review link is the token and nothing else: a tenant ID alone never
    // resolves to a session or a token.
    const { data: byToken } = await supabase
      .from("tenant_site_config")
      .select("tenant_id")
      .eq("client_review_token", reviewKey)
      .maybeSingle();
    if (!byToken) return { success: false, error: "Review link not found." };
    const tenantId = (byToken as { tenant_id: string }).tenant_id;
    const safeToken = reviewKey;

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("id, slug, brand_config")
      .eq("id", tenantId)
      .single();

    if (tenantError || !tenant) {
      return {
        success: false,
        error: tenantError?.message ?? "Tenant not found",
      };
    }

    const { data: siteConfig } = await supabase
      .from("tenant_site_config")
      .select(
        "client_selected_template_slug, client_feedback_tone, client_feedback_cta_intensity, client_feedback_layout_preference, client_feedback_notes, client_feedback_submitted_at, client_mix_source_templates, client_mix_submitted_at",
      )
      .eq("tenant_id", tenantId)
      .single();

    const { data: versionsRows } = await supabase
      .from("tenant_site_versions")
      .select("id, change_source, summary, template_slug, created_at")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(12);

    let variants: ClientReviewVariant[] = [];
    const { data: variantRows, error: variantError } = await supabase
      .from("tenant_site_variants")
      .select(
        "variant_index, variant_label, variant_rationale, template_slug, status",
      )
      .eq("tenant_id", tenantId)
      .order("variant_index", { ascending: true });

    if (!variantError) {
      variants = ((variantRows ?? []) as Array<Record<string, unknown>>).map(
        (row) => ({
          variantIndex:
            typeof row.variant_index === "number" ? row.variant_index : 0,
          label:
            typeof row.variant_label === "string"
              ? row.variant_label
              : "Variant",
          rationale:
            typeof row.variant_rationale === "string"
              ? row.variant_rationale
              : null,
          templateSlug:
            typeof row.template_slug === "string"
              ? row.template_slug
              : "modern",
          status: (typeof row.status === "string"
            ? row.status
            : "generated") as SiteVariantRecord["status"],
        }),
      );
    }

    const brandConfig =
      (tenant as { brand_config?: Record<string, unknown> }).brand_config ?? {};
    const businessName =
      typeof brandConfig.business_name === "string"
        ? brandConfig.business_name
        : "Your Business";

    const selectedVariantRow = variants.find((v) => v.status === "selected");
    const selectedVariantIndex = selectedVariantRow
      ? selectedVariantRow.variantIndex
      : null;

    return {
      success: true,
      data: {
        tenantId,
        slug: (tenant as { slug: string }).slug,
        businessName,
        selectedTemplateSlug:
          (
            siteConfig as {
              client_selected_template_slug?: string | null;
            } | null
          )?.client_selected_template_slug ?? null,
        selectedVariantIndex,
        reviewToken: safeToken,
        feedback: {
          tone:
            (siteConfig as { client_feedback_tone?: string | null } | null)
              ?.client_feedback_tone ?? null,
          ctaIntensity:
            (
              siteConfig as {
                client_feedback_cta_intensity?: string | null;
              } | null
            )?.client_feedback_cta_intensity ?? null,
          layoutPreference:
            (
              siteConfig as {
                client_feedback_layout_preference?: string | null;
              } | null
            )?.client_feedback_layout_preference ?? null,
          notes:
            (siteConfig as { client_feedback_notes?: string | null } | null)
              ?.client_feedback_notes ?? null,
          submittedAt:
            (
              siteConfig as {
                client_feedback_submitted_at?: string | null;
              } | null
            )?.client_feedback_submitted_at ?? null,
        },
        mix: {
          sourceTemplates:
            (
              siteConfig as {
                client_mix_source_templates?: string[] | null;
              } | null
            )?.client_mix_source_templates ?? [],
          submittedAt:
            (siteConfig as { client_mix_submitted_at?: string | null } | null)
              ?.client_mix_submitted_at ?? null,
        },
        versions: ((versionsRows ?? []) as Array<Record<string, unknown>>).map(
          (row) => ({
            id: String(row.id ?? ""),
            changeSource: String(row.change_source ?? "unknown_change"),
            summary: (row.summary as string | null | undefined) ?? null,
            templateSlug:
              (row.template_slug as string | null | undefined) ?? null,
            createdAt: String(row.created_at ?? new Date().toISOString()),
          }),
        ),
        variants,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

interface IntendedVariantRow {
  variantIndex: number;
  templateSlug: string;
  sections: SectionConfig[];
}

type IntendedVariantLookup =
  | { kind: "found"; row: IntendedVariantRow }
  | { kind: "none" }
  | { kind: "table_missing" }
  | { kind: "not_found"; error: string }
  | { kind: "error"; error: string };

async function resolveIntendedVariantRow(
  supabase: ReturnType<typeof getAdminClient>,
  tenantId: string,
  templateSlug: string,
  variantIndex?: number | null,
): Promise<IntendedVariantLookup> {
  const hasExplicitIndex =
    typeof variantIndex === "number" && Number.isInteger(variantIndex);

  const query = hasExplicitIndex
    ? supabase
        .from("tenant_site_variants")
        .select("variant_index, template_slug, sections_json")
        .eq("tenant_id", tenantId)
        .eq("variant_index", variantIndex)
        .maybeSingle()
    : supabase
        .from("tenant_site_variants")
        .select("variant_index, template_slug, sections_json")
        .eq("tenant_id", tenantId)
        .eq("template_slug", templateSlug)
        .order("variant_index", { ascending: true })
        .limit(1)
        .maybeSingle();

  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaTable(error.message)) return { kind: "table_missing" };
    return { kind: "error", error: error.message };
  }
  if (!data) {
    if (hasExplicitIndex) {
      return {
        kind: "not_found",
        error: `Selected variant ${variantIndex} not found.`,
      };
    }
    return { kind: "none" };
  }

  const record = data as Record<string, unknown>;
  const resolvedIndex =
    typeof record.variant_index === "number"
      ? record.variant_index
      : (variantIndex ?? 1);
  const resolvedSlug =
    typeof record.template_slug === "string" && record.template_slug.trim()
      ? record.template_slug.trim()
      : templateSlug;
  const rawSections = Array.isArray(record.sections_json)
    ? (record.sections_json as SectionConfig[])
    : [];

  return {
    kind: "found",
    row: {
      variantIndex: resolvedIndex,
      templateSlug: resolvedSlug,
      sections: rawSections,
    },
  };
}

async function syncSiteConfigFromVariantRow(
  supabase: ReturnType<typeof getAdminClient>,
  tenantId: string,
  variant: IntendedVariantRow,
  now: string,
): Promise<ActionResult<string>> {
  const resolvedSlug =
    findTemplateBySlug(variant.templateSlug)?.slug ?? variant.templateSlug;
  const ensuredRecord = await ensureSiteTemplateRecord(supabase, resolvedSlug);
  let templateId: string | null = ensuredRecord?.id ?? null;

  if (!templateId) {
    const { data: tplRow } = await supabase
      .from("site_templates")
      .select("id")
      .eq("slug", resolvedSlug)
      .maybeSingle();
    if (tplRow && typeof (tplRow as { id?: unknown }).id === "string") {
      templateId = (tplRow as { id: string }).id;
    }
  }

  const activeSections =
    variant.sections.length > 0
      ? assignMissingIds(variant.sections)
      : assignMissingIds(
          getTemplate(resolvedSlug).default_layout_json.map((s, i) => ({
            ...s,
            order: i + 1,
            config: { ...s.config },
            content: s.content ? { ...s.content } : undefined,
          })),
        );

  const configPayload: Record<string, unknown> = {
    tenant_id: tenantId,
    ...(templateId ? { template_id: templateId } : {}),
    active_sections_json: activeSections,
    client_selected_template_slug: resolvedSlug,
    updated_at: now,
  };

  const { error } = await upsertTenantSiteConfigWithFallback(
    supabase,
    configPayload,
  );
  if (error) {
    return { success: false, error: error.message };
  }
  return { success: true, data: resolvedSlug };
}

async function markSingleVariantSelected(
  supabase: ReturnType<typeof getAdminClient>,
  tenantId: string,
  variantIndex: number,
  now: string,
): Promise<ActionResult<void>> {
  const { error: clearStatusError } = await supabase
    .from("tenant_site_variants")
    .update({
      status: "sent_to_review",
      updated_at: now,
    })
    .eq("tenant_id", tenantId);

  if (clearStatusError) {
    if (isMissingSchemaTable(clearStatusError.message)) {
      return { success: true };
    }
    return { success: false, error: clearStatusError.message };
  }

  const { error: markSelectedError } = await supabase
    .from("tenant_site_variants")
    .update({ status: "selected", updated_at: now })
    .eq("tenant_id", tenantId)
    .eq("variant_index", variantIndex);

  if (markSelectedError && !isMissingSchemaTable(markSelectedError.message)) {
    return { success: false, error: markSelectedError.message };
  }

  return { success: true };
}

export async function selectClientVariantByReviewToken(
  reviewToken: string,
  templateSlug: string,
  feedback?: {
    tone?: string | null;
    ctaIntensity?: string | null;
    layoutPreference?: string | null;
    notes?: string | null;
  },
  variantIndex?: number | null,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();

    let tenantId: string | null = null;
    const { data: byToken } = await supabase
      .from("tenant_site_config")
      .select("tenant_id")
      .eq("client_review_token", reviewToken)
      .single();

    if (byToken) {
      tenantId = (byToken as { tenant_id: string }).tenant_id;
    } else {
      return { success: false, error: "Review link not found." };
    }

    const now = new Date().toISOString();
    const intended = await resolveIntendedVariantRow(
      supabase,
      tenantId,
      templateSlug,
      variantIndex,
    );
    if (intended.kind === "not_found" || intended.kind === "error") {
      return { success: false, error: intended.error };
    }

    let effectiveTemplateSlug = templateSlug;
    let selectedIndex: number | null = null;

    if (intended.kind === "found") {
      // Synchronize tenant_site_config directly from the chosen variant row
      // instead of resetting active_sections_json to generic template defaults.
      const synced = await syncSiteConfigFromVariantRow(
        supabase,
        tenantId,
        intended.row,
        now,
      );
      if (!synced.success || !synced.data) {
        return {
          success: false,
          error: synced.error ?? "Failed to synchronize selected variant",
        };
      }
      effectiveTemplateSlug = synced.data;
      selectedIndex = intended.row.variantIndex;

      const marked = await markSingleVariantSelected(
        supabase,
        tenantId,
        selectedIndex,
        now,
      );
      if (!marked.success) {
        return { success: false, error: marked.error };
      }
    } else {
      // Fallback for tenants without stored tenant_site_variants rows.
      const apply = await applyTemplateUnguarded(tenantId, templateSlug);
      if (!apply.success) {
        return {
          success: false,
          error: apply.error ?? "Failed to apply template",
        };
      }
    }

    const metadataUpdate: Record<string, unknown> = {
      client_selected_template_slug: effectiveTemplateSlug,
      client_selected_at: now,
      client_feedback_tone: feedback?.tone ?? null,
      client_feedback_cta_intensity: feedback?.ctaIntensity ?? null,
      client_feedback_layout_preference: feedback?.layoutPreference ?? null,
      client_feedback_notes: feedback?.notes?.trim()
        ? feedback.notes.trim().slice(0, 3000)
        : null,
      client_feedback_submitted_at: now,
      client_mix_source_templates: null,
      client_mix_submitted_at: null,
      updated_at: now,
    };

    const { error } = await supabase
      .from("tenant_site_config")
      .update(metadataUpdate)
      .eq("tenant_id", tenantId);

    if (error) {
      // Keep backward compatibility if migration 010 has not yet been applied.
      safeRevalidatePath(`/admin/dashboard/${tenantId}`);
      safeRevalidatePath(`/review/${reviewToken}`);
      safeRevalidatePath(`/edit/${reviewToken}`);
      safeRevalidatePath(`/_preview/${tenantId}`);
      safeRevalidatePath("/_sites", "layout");
      return { success: true };
    }

    const selectionLabel =
      selectedIndex != null
        ? `${effectiveTemplateSlug} (variant ${selectedIndex})`
        : effectiveTemplateSlug;

    await saveTenantSiteVersion(
      tenantId,
      "client_selected_variant",
      `Client selected ${selectionLabel} with feedback preferences`,
      {
        lifecycleMeta: {
          reasonCategory: "client_request",
          reasonText: normalizeLifecycleReason(feedback?.notes ?? null),
        },
      },
    );

    safeRevalidatePath(`/admin/dashboard/${tenantId}`);
    safeRevalidatePath(`/review/${reviewToken}`);
    safeRevalidatePath(`/edit/${reviewToken}`);
    safeRevalidatePath(`/_preview/${tenantId}`);
    safeRevalidatePath("/_sites", "layout");
    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

export async function mixClientVariantsByReviewToken(
  reviewToken: string,
  primaryTemplateSlug: string,
  mixSourceTemplates: string[],
  feedback?: {
    tone?: string | null;
    ctaIntensity?: string | null;
    layoutPreference?: string | null;
    notes?: string | null;
  },
  primaryVariantIndex?: number | null,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();

    let tenantId: string | null = null;
    const { data: byToken } = await supabase
      .from("tenant_site_config")
      .select("tenant_id")
      .eq("client_review_token", reviewToken)
      .single();

    if (byToken) {
      tenantId = (byToken as { tenant_id: string }).tenant_id;
    } else {
      return { success: false, error: "Review link not found." };
    }

    const now = new Date().toISOString();
    const intended = await resolveIntendedVariantRow(
      supabase,
      tenantId,
      primaryTemplateSlug,
      primaryVariantIndex,
    );
    if (intended.kind === "not_found" || intended.kind === "error") {
      return { success: false, error: intended.error };
    }

    let effectiveTemplateSlug = primaryTemplateSlug;
    let selectedIndex: number | null = null;

    if (intended.kind === "found") {
      const synced = await syncSiteConfigFromVariantRow(
        supabase,
        tenantId,
        intended.row,
        now,
      );
      if (!synced.success || !synced.data) {
        return {
          success: false,
          error: synced.error ?? "Failed to synchronize mixed variant direction",
        };
      }
      effectiveTemplateSlug = synced.data;
      selectedIndex = intended.row.variantIndex;

      const marked = await markSingleVariantSelected(
        supabase,
        tenantId,
        selectedIndex,
        now,
      );
      if (!marked.success) {
        return { success: false, error: marked.error };
      }
    } else {
      const apply = await applyTemplateUnguarded(tenantId, primaryTemplateSlug);
      if (!apply.success) {
        return {
          success: false,
          error: apply.error ?? "Failed to apply mixed template direction",
        };
      }
    }

    const normalizedMix = Array.from(
      new Set(mixSourceTemplates.filter(Boolean)),
    ).slice(0, 3);

    const metadataUpdate: Record<string, unknown> = {
      client_selected_template_slug: effectiveTemplateSlug,
      client_selected_at: now,
      client_feedback_tone: feedback?.tone ?? null,
      client_feedback_cta_intensity: feedback?.ctaIntensity ?? null,
      client_feedback_layout_preference: feedback?.layoutPreference ?? null,
      client_feedback_notes: feedback?.notes?.trim()
        ? feedback.notes.trim().slice(0, 3000)
        : null,
      client_feedback_submitted_at: now,
      client_mix_source_templates: normalizedMix,
      client_mix_submitted_at: now,
      updated_at: now,
    };

    const { error } = await supabase
      .from("tenant_site_config")
      .update(metadataUpdate)
      .eq("tenant_id", tenantId);

    if (error) {
      safeRevalidatePath(`/admin/dashboard/${tenantId}`);
      safeRevalidatePath(`/review/${reviewToken}`);
      safeRevalidatePath(`/edit/${reviewToken}`);
      safeRevalidatePath(`/_preview/${tenantId}`);
      safeRevalidatePath("/_sites", "layout");
      return { success: true };
    }

    const selectionLabel =
      selectedIndex != null
        ? `${effectiveTemplateSlug} (variant ${selectedIndex})`
        : effectiveTemplateSlug;
    const mixSummary = normalizedMix.length
      ? `Client selected ${selectionLabel} mixed with ${normalizedMix.join(", ")}`
      : `Client selected ${selectionLabel} as mixed direction`;

    await saveTenantSiteVersion(tenantId, "client_mixed_variant", mixSummary, {
      lifecycleMeta: {
        reasonCategory: "client_request",
        reasonText:
          normalizeLifecycleReason(feedback?.notes ?? null) ??
          (normalizedMix.length > 0
            ? `Mixed with ${normalizedMix.join(", ")}`
            : null),
      },
    });

    safeRevalidatePath(`/admin/dashboard/${tenantId}`);
    safeRevalidatePath(`/review/${reviewToken}`);
    safeRevalidatePath(`/edit/${reviewToken}`);
    safeRevalidatePath(`/_preview/${tenantId}`);
    safeRevalidatePath("/_sites", "layout");
    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

function setSectionConfig(
  sections: SectionConfig[],
  sectionId: SectionId,
  changes: Partial<SectionConfig>,
): SectionConfig[] {
  return sections.map((section) => {
    if (section.section !== sectionId) return section;
    return {
      ...section,
      ...changes,
      config: {
        ...section.config,
        ...(changes.config ?? {}),
      },
    };
  });
}

function normalizeSectionOrder(sections: SectionConfig[]): SectionConfig[] {
  return assignMissingIds(
    [...sections]
      .sort((a, b) => a.order - b.order)
      .map((section, index) => ({ ...section, order: index + 1 })),
  );
}

async function resolveTenantIdFromReviewKey(
  reviewKey: string,
): Promise<string | null> {
  const supabase = getAdminClient();
  const { data: byToken } = await supabase
    .from("tenant_site_config")
    .select("tenant_id")
    .eq("client_review_token", reviewKey)
    .single();
  if (byToken) return (byToken as { tenant_id: string }).tenant_id;
  return null;
}

function mapRegenerationRow(
  row: Record<string, unknown>,
): ClientVariantGeneration {
  const generationIndex =
    typeof row.generation_index === "number" ? row.generation_index : 0;
  return {
    id: typeof row.id === "string" ? row.id : "",
    generationIndex,
    templateSlug:
      typeof row.template_slug === "string" ? row.template_slug : "modern",
    sections: Array.isArray(row.sections_json)
      ? (row.sections_json as SectionConfig[])
      : [],
    clientNote: typeof row.client_note === "string" ? row.client_note : null,
    isSelected: row.is_selected === true,
    createdAt:
      typeof row.created_at === "string"
        ? row.created_at
        : new Date().toISOString(),
    isBaseline: generationIndex === 0,
  };
}

/**
 * Read all comparable generations (baseline + regens) for a tenant, plus
 * quota usage. Powers the client portal's side-by-side comparison view.
 * Returns an empty generation list (not an error) if migration 026 has not
 * been applied yet in a given environment, matching the backward-compat
 * pattern used elsewhere in this file (isMissingSchemaTable).
 */
export async function getClientVariantRegenState(
  reviewToken: string,
): Promise<ActionResult<ClientVariantRegenState>> {
  try {
    const supabase = getAdminClient();
    const tenantId = await resolveTenantIdFromReviewKey(reviewToken);
    if (!tenantId) return { success: false, error: "Review link not found." };

    const { data: configRow, error: configError } = await supabase
      .from("tenant_site_config")
      .select("client_regen_count, client_regen_quota")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    const regenCount =
      !configError &&
      configRow &&
      typeof (configRow as Record<string, unknown>).client_regen_count ===
        "number"
        ? ((configRow as Record<string, unknown>).client_regen_count as number)
        : 0;
    const regenQuota =
      !configError &&
      configRow &&
      typeof (configRow as Record<string, unknown>).client_regen_quota ===
        "number"
        ? ((configRow as Record<string, unknown>).client_regen_quota as number)
        : CLIENT_REGEN_DEFAULT_QUOTA;

    const { data: genRows, error: genError } = await supabase
      .from("tenant_variant_regenerations")
      .select(
        "id, generation_index, template_slug, sections_json, client_note, is_selected, created_at",
      )
      .eq("tenant_id", tenantId)
      .order("generation_index", { ascending: true });

    if (genError) {
      if (isMissingSchemaTable(genError.message)) {
        return {
          success: true,
          data: {
            generations: [],
            regenCount: 0,
            regenQuota: CLIENT_REGEN_DEFAULT_QUOTA,
            regensRemaining: CLIENT_REGEN_DEFAULT_QUOTA,
          },
        };
      }
      return { success: false, error: genError.message };
    }

    const generations = ((genRows ?? []) as Array<Record<string, unknown>>).map(
      mapRegenerationRow,
    );

    return {
      success: true,
      data: {
        generations,
        regenCount,
        regenQuota,
        regensRemaining: Math.max(0, regenQuota - regenCount),
      },
    };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

/**
 * Client marks a specific past generation (baseline or a prior regen) as
 * their current pick, without spending a regen. Applies its sections as the
 * live active_sections_json, same as selecting a variant in the original
 * A/B/C review — but scoped to the regen-comparison generations table.
 */
export async function selectClientVariantGeneration(
  reviewToken: string,
  generationId: string,
): Promise<ActionResult<void>> {
  try {
    const supabase = getAdminClient();
    const tenantId = await resolveTenantIdFromReviewKey(reviewToken);
    if (!tenantId) return { success: false, error: "Review link not found." };

    const { data: genRow, error: genError } = await supabase
      .from("tenant_variant_regenerations")
      .select("id, generation_index, template_slug, sections_json")
      .eq("tenant_id", tenantId)
      .eq("id", generationId)
      .single();

    if (genError || !genRow) {
      return { success: false, error: "Generation not found." };
    }

    const row = genRow as Record<string, unknown>;
    // A generation saved before section ids existed has none; add them so this
    // write cannot put position-only sections back into the active layout.
    const sections = assignMissingIds(
      Array.isArray(row.sections_json)
        ? (row.sections_json as SectionConfig[])
        : [],
    );
    const templateSlug =
      typeof row.template_slug === "string" ? row.template_slug : "modern";

    const { error: updateConfigError } = await supabase
      .from("tenant_site_config")
      .update({
        active_sections_json: sections,
        client_selected_template_slug: templateSlug,
        client_selected_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenantId);

    if (updateConfigError) {
      return { success: false, error: updateConfigError.message };
    }

    // Clear is_selected on all generations, then set it on the chosen one.
    await supabase
      .from("tenant_variant_regenerations")
      .update({ is_selected: false })
      .eq("tenant_id", tenantId);
    const { error: markError } = await supabase
      .from("tenant_variant_regenerations")
      .update({ is_selected: true })
      .eq("tenant_id", tenantId)
      .eq("id", generationId);
    if (markError) {
      return { success: false, error: markError.message };
    }

    await saveTenantSiteVersion(
      tenantId,
      "client_selected_variant",
      `Client selected generation ${row.generation_index} (${templateSlug}) from regen comparison`,
      {
        lifecycleMeta: {
          reasonCategory: "client_request",
        },
      },
    );

    revalidatePath(`/admin/dashboard/${tenantId}`);
    revalidatePath(`/review/${reviewToken}`);
    revalidatePath(`/edit/${reviewToken}`);
    revalidatePath(`/_preview/${tenantId}`);
    return { success: true };
  } catch (err) {
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

export interface RegenerateVariantResult {
  regenCount: number;
  regenQuota: number;
  regensRemaining: number;
  generationIndex: number;
}

export async function regenerateSelectedVariantByReviewToken(
  reviewToken: string,
  preferredTemplateSlug?: string,
  clientNote?: string | null,
): Promise<ActionResult<RegenerateVariantResult>> {
  try {
    const supabase = getAdminClient();

    let tenantId: string | null = null;
    const { data: byToken } = await supabase
      .from("tenant_site_config")
      .select("tenant_id")
      .eq("client_review_token", reviewToken)
      .single();

    if (byToken) {
      tenantId = (byToken as { tenant_id: string }).tenant_id;
    } else {
      return { success: false, error: "Review link not found." };
    }

    // Funnel (F7): client-triggered AI regeneration unlocks after payment.
    const aiAccess = await getTenantAiAccess(supabase, tenantId);
    if (!aiAccess.unlocked) return { success: false, error: AI_LOCKED_MESSAGE };

    // ── Initiative 12: enforce the client regen quota ──────────────────
    // Regens are capped (default 3, see CLIENT_REGEN_DEFAULT_QUOTA / the
    // client_regen_quota column) so a self-serve "try again" button can't
    // generate unbounded AI/compute cost. Admins can still bypass this via
    // the admin dashboard's own variant tools, which don't call this
    // function's quota path (see ai-variants-panel.tsx).
    const { data: quotaRow, error: quotaError } = await supabase
      .from("tenant_site_config")
      .select(
        "template_id, client_selected_template_slug, client_feedback_tone, client_feedback_cta_intensity, client_feedback_layout_preference, client_mix_source_templates, client_regen_count, client_regen_quota, active_sections_json, site_templates(slug)",
      )
      .eq("tenant_id", tenantId)
      .single();

    if (quotaError) {
      return { success: false, error: quotaError.message };
    }

    const quotaRowData = (quotaRow ?? {}) as Record<string, unknown>;
    const regenCount =
      typeof quotaRowData.client_regen_count === "number"
        ? quotaRowData.client_regen_count
        : 0;
    const regenQuota =
      typeof quotaRowData.client_regen_quota === "number"
        ? quotaRowData.client_regen_quota
        : CLIENT_REGEN_DEFAULT_QUOTA;

    if (regenCount >= regenQuota) {
      return {
        success: false,
        error: `You've used all ${regenQuota} regenerations for this site. Please add a note describing what you'd like changed and our team will follow up directly.`,
      };
    }

    // Capture the baseline (generation 0) the first time a regen is
    // requested, so the client always has something to compare their first
    // regen against — otherwise generation 1 would be the first entry with
    // nothing "before" it to look at side by side.
    const { data: existingGenerations } = await supabase
      .from("tenant_variant_regenerations")
      .select("generation_index")
      .eq("tenant_id", tenantId);
    const hasBaseline = ((existingGenerations ?? []) as Array<{
      generation_index: number;
    }>).some((g) => g.generation_index === 0);

    if (!hasBaseline) {
      const baselineTemplateSlug =
        (quotaRowData.client_selected_template_slug as string | null) ??
        (
          quotaRowData.site_templates as { slug?: string } | null | undefined
        )?.slug ??
        "modern";
      const baselineSections = Array.isArray(quotaRowData.active_sections_json)
        ? quotaRowData.active_sections_json
        : [];
      await supabase.from("tenant_variant_regenerations").insert({
        tenant_id: tenantId,
        generation_index: 0,
        template_slug: baselineTemplateSlug,
        sections_json: baselineSections,
        client_note: null,
        is_selected: false,
      });
    }

    const { data: siteConfig } = await supabase
      .from("tenant_site_config")
      .select(
        "template_id, client_selected_template_slug, client_feedback_tone, client_feedback_cta_intensity, client_feedback_layout_preference, client_mix_source_templates, site_templates(slug)",
      )
      .eq("tenant_id", tenantId)
      .single();

    const row = (siteConfig ?? {}) as Record<string, unknown>;
    const linkedTemplateSlug =
      (row.site_templates as { slug?: string } | null | undefined)?.slug ??
      null;
    const selectedTemplateSlug =
      (row.client_selected_template_slug as string | null | undefined) ?? null;
    const baseTemplateSlug =
      preferredTemplateSlug?.trim() ||
      selectedTemplateSlug ||
      linkedTemplateSlug ||
      "modern";

    const tone =
      (row.client_feedback_tone as string | null | undefined) ?? null;
    const ctaIntensity =
      (row.client_feedback_cta_intensity as string | null | undefined) ?? null;
    const layoutPreference =
      (row.client_feedback_layout_preference as string | null | undefined) ??
      null;
    const mixSourceTemplates =
      (row.client_mix_source_templates as string[] | null | undefined) ?? [];

    let regeneratedSections = getTemplate(
      baseTemplateSlug,
    ).default_layout_json.map((section) => ({
      ...section,
      config: { ...section.config },
    }));

    // Tone adjustments
    if (tone === "professional" || tone === "premium") {
      regeneratedSections = setSectionConfig(regeneratedSections, "trust", {
        enabled: true,
        config: { variant: "full-width" },
      });
    }
    if (tone === "friendly") {
      regeneratedSections = setSectionConfig(regeneratedSections, "hero", {
        config: { variant: "centered" },
      });
    }
    if (tone === "direct") {
      regeneratedSections = setSectionConfig(regeneratedSections, "hero", {
        config: { variant: "split" },
      });
    }

    // CTA intensity adjustments
    if (ctaIntensity === "soft") {
      regeneratedSections = setSectionConfig(regeneratedSections, "booking", {
        config: { variant: "inline" },
      });
      regeneratedSections = setSectionConfig(regeneratedSections, "financing", {
        enabled: false,
      });
    }
    if (ctaIntensity === "strong") {
      regeneratedSections = setSectionConfig(regeneratedSections, "booking", {
        config: { variant: "modal-trigger" },
      });
      regeneratedSections = setSectionConfig(regeneratedSections, "financing", {
        enabled: true,
      });
    }

    // Layout preference adjustments
    if (layoutPreference === "compact") {
      regeneratedSections = setSectionConfig(regeneratedSections, "services", {
        config: { columns: 2 },
      });
    }
    if (layoutPreference === "spacious") {
      regeneratedSections = setSectionConfig(regeneratedSections, "services", {
        config: { columns: 3 },
      });
    }

    // Mix influence adjustments
    if (mixSourceTemplates.includes("bold")) {
      regeneratedSections = setSectionConfig(regeneratedSections, "hero", {
        config: { variant: "split" },
      });
      regeneratedSections = setSectionConfig(regeneratedSections, "financing", {
        enabled: true,
      });
    }
    if (mixSourceTemplates.includes("trust-first")) {
      regeneratedSections = setSectionConfig(regeneratedSections, "reviews", {
        enabled: true,
        order: 2,
      });
    }
    if (mixSourceTemplates.includes("modern")) {
      regeneratedSections = setSectionConfig(regeneratedSections, "hero", {
        config: { variant: "centered" },
      });
    }

    regeneratedSections = normalizeSectionOrder(regeneratedSections);
    const normalizedNote = clientNote?.trim()
      ? clientNote.trim().slice(0, 1000)
      : null;
    const newGenerationIndex = regenCount + 1;

    const { error: updateError } = await supabase
      .from("tenant_site_config")
      .update({
        active_sections_json: regeneratedSections,
        client_regen_count: newGenerationIndex,
        updated_at: new Date().toISOString(),
      })
      .eq("tenant_id", tenantId);

    if (updateError) {
      return { success: false, error: updateError.message };
    }

    // Persist this attempt as its own comparable generation and mark it as
    // the current pick (clearing the flag on all prior generations first).
    await supabase
      .from("tenant_variant_regenerations")
      .update({ is_selected: false })
      .eq("tenant_id", tenantId);
    await supabase.from("tenant_variant_regenerations").insert({
      tenant_id: tenantId,
      generation_index: newGenerationIndex,
      template_slug: baseTemplateSlug,
      sections_json: regeneratedSections,
      client_note: normalizedNote,
      is_selected: true,
    });

    await saveTenantSiteVersion(
      tenantId,
      "client_regenerated_variant",
      `Regenerated ${baseTemplateSlug} using saved feedback${mixSourceTemplates.length ? ` and mix (${mixSourceTemplates.join(", ")})` : ""}${normalizedNote ? ` — client note: "${normalizedNote}"` : ""}`,
      {
        lifecycleMeta: {
          reasonCategory: "client_request",
          reasonText:
            normalizedNote ??
            (mixSourceTemplates.length > 0
              ? `Regeneration with mix: ${mixSourceTemplates.join(", ")}`
              : null),
        },
      },
    );

    revalidatePath("/admin/dashboard");
    revalidatePath(`/admin/dashboard/${tenantId}`);
    revalidatePath(`/review/${reviewToken}`);
    revalidatePath(`/edit/${reviewToken}`);
    revalidatePath("/_sites", "layout");
    revalidatePath(`/_preview/${tenantId}`);

    return {
      success: true,
      data: {
        regenCount: newGenerationIndex,
        regenQuota,
        regensRemaining: Math.max(0, regenQuota - newGenerationIndex),
        generationIndex: newGenerationIndex,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}
