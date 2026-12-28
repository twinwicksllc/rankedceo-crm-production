import { stripUnverifiedReviewData } from "@/lib/waas/reviews";
import type { GeneratedSiteVariant } from "@/lib/waas/types";
import type {
  SectionConfig,
  SectionId,
  SiteTemplate,
  SeoStrategy,
} from "@/lib/waas/templates/types";
import {
  getAdminClient,
  normalizeOrder,
  GEMINI_API_BASE,
  GEMINI_MODEL,
} from "./_shared";
import type { SiteTemplateDbClient } from "@/lib/waas/templates/site-template-db";
import type { GenerationProfile } from "./types";

// ---------------------------------------------------------------------------
// Tier 2 — Gemini AI enhancement (runs after Tier 1 is persisted)
// ---------------------------------------------------------------------------

function buildGeminiPrompt(
  profile: GenerationProfile,
  template: SiteTemplate,
  tier1: GeneratedSiteVariant,
): string {
  const strategyInstructions: Record<SeoStrategy, string> = {
    "local-service":
      'Weight "[City] [Trade]" keyword clusters throughout headlines and subheadlines. Ensure NAP-style information is present in the hero and about sections.',
    "trust-authority":
      "Emphasise credentials, certifications, years of experience, and E-E-A-T signals. Every section should reinforce expertise and trustworthiness.",
    "visual-portfolio":
      "Lead with project outcomes and visual language. Hero and services copy should invoke imagery of completed work and transformation.",
    emergency:
      'Use urgency language throughout: "fast", "24/7", "same-day". Every CTA must convey immediacy. Hero headline must include a strong availability signal.',
    consultative:
      "Use a consultative, educational tone. FAQ and How-It-Works sections must be detailed and step-oriented. Avoid salesy language.",
    conversion:
      'Maximise CTA density. Every section should include a micro-conversion hook. Use offer language ("free estimate", "no obligation") naturally.',
  };

  const toneInstructions = [
    template.mood &&
      `The template aesthetic is "${template.mood}". Tone the copy to match.`,
    profile.tone &&
      profile.tone !== "Professional" &&
      `The business prefers a "${profile.tone}" voice.`,
  ]
    .filter(Boolean)
    .join(" ");

  return [
    "You are an expert copywriter for local service business websites.",
    "Enhance the copy in the provided site variant JSON.",
    "Return ONLY valid JSON matching the input structure exactly — same keys, same section IDs.",
    "Do NOT add or remove sections. Do NOT change enabled/order values.",
    "Do NOT invent factual claims, certifications, or specific numbers unless they appear in the business inputs.",
    "",
    `SEO strategy: ${template.seo_strategy}`,
    strategyInstructions[template.seo_strategy],
    toneInstructions,
    "",
    `Business name: ${profile.businessName}`,
    `Trade: ${profile.trade}`,
    `Location: ${profile.location}`,
    `Service area: ${profile.serviceArea}`,
    `Target audience: ${profile.targetAudience}`,
    `USP: ${profile.usp}`,
    `Tagline: ${profile.tagline || "none provided"}`,
    `Primary CTA: ${profile.primaryCta}`,
    `About narrative: ${profile.aboutNarrative}`,
    `Value propositions: ${profile.valuePropositions.join(" | ") || "none provided"}`,
    `Key SEO phrases: ${profile.keyPhrases.join(" | ") || "none provided"}`,
    `Services offered: ${profile.services.join(" | ") || "none provided"}`,
    "",
    "Current variant JSON to enhance:",
    JSON.stringify(tier1, null, 2),
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * AI output must never carry review data (fabricated reviews or ratings);
 * only owner-entered data from the editor is ever shown on a site.
 */
function sanitizeSections(value: unknown): SectionConfig[] {
  return stripUnverifiedReviewData(sanitizeSectionsRaw(value));
}

function sanitizeSectionsRaw(value: unknown): SectionConfig[] {
  if (!Array.isArray(value)) return [];
  const allowed: SectionId[] = [
    "hero",
    "answer-first-aeo",
    "bento-emergency",
    "services",
    "trust",
    "financing",
    "booking",
    "reviews",
    "about",
    "faq",
    "how-it-works",
    "gallery",
  ];
  return value
    .filter((row) => row && typeof row === "object")
    .map((row) => row as Record<string, unknown>)
    .filter(
      (row) =>
        typeof row.section === "string" &&
        allowed.includes(row.section as SectionId),
    )
    .map((row, index) => ({
      section: row.section as SectionId,
      enabled: typeof row.enabled === "boolean" ? row.enabled : true,
      order: typeof row.order === "number" ? row.order : index + 1,
      config:
        row.config && typeof row.config === "object"
          ? (row.config as Record<string, unknown>)
          : {},
      content:
        row.content && typeof row.content === "object"
          ? (row.content as Record<string, unknown>)
          : undefined,
    }));
}

const OPTIONAL_TIER2_CONFIG_COLUMNS = new Set([
  "ai_enhancement_completed_at",
  "ai_enhancement_status",
]);

function parseMissingConfigColumn(errorMessage: string): string | null {
  const match = errorMessage.match(
    /Could not find the '([^']+)' column of 'tenant_site_config' in the schema cache/i,
  );
  return match?.[1] ?? null;
}

type GuardedConfigUpdateResult =
  | { status: "written" }
  | { status: "conflict" }
  | { status: "error"; message: string };

async function updateTenantSiteConfigGuarded(
  supabase: SiteTemplateDbClient,
  input: {
    tenantId: string;
    payload: Record<string, unknown>;
    expectedUpdatedAt: string | null;
    expectedTemplateId: string | null;
    expectedClientSelectedSlug?: string | null;
    matchClientSelectedSlug: boolean;
  },
): Promise<GuardedConfigUpdateResult> {
  const mutablePayload: Record<string, unknown> = { ...input.payload };

  for (let attempt = 0; attempt < 6; attempt += 1) {
    let query = supabase
      .from("tenant_site_config")
      .update(mutablePayload)
      .eq("tenant_id", input.tenantId);

    query =
      input.expectedUpdatedAt === null
        ? query.is("updated_at", null)
        : query.eq("updated_at", input.expectedUpdatedAt);

    query =
      input.expectedTemplateId === null
        ? query.is("template_id", null)
        : query.eq("template_id", input.expectedTemplateId);

    if (input.matchClientSelectedSlug) {
      query =
        input.expectedClientSelectedSlug === null ||
        input.expectedClientSelectedSlug === undefined
          ? query.is("client_selected_template_slug", null)
          : query.eq(
              "client_selected_template_slug",
              input.expectedClientSelectedSlug,
            );
    }

    const { data, error } = await query.select("id");
    if (!error) {
      if (!Array.isArray(data) || data.length === 0) {
        return { status: "conflict" };
      }
      return { status: "written" };
    }

    const msg = error.message ?? "";
    const missingCol = parseMissingConfigColumn(msg);
    if (
      missingCol &&
      OPTIONAL_TIER2_CONFIG_COLUMNS.has(missingCol) &&
      missingCol in mutablePayload
    ) {
      delete mutablePayload[missingCol];
      continue;
    }

    return { status: "error", message: msg };
  }

  return {
    status: "error",
    message: "tenant_site_config guarded update exceeded retry limit.",
  };
}

export async function runGeminiEnhancement(
  tenantId: string,
  tier1: GeneratedSiteVariant,
  profile: GenerationProfile,
  template: SiteTemplate,
  supabaseClient?: SiteTemplateDbClient,
): Promise<void> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return;

  const supabase = supabaseClient ?? getAdminClient();
  const now = new Date().toISOString();

  // Record that we started (best-effort if migration 022 column is absent)
  try {
    await supabase
      .from("tenant_site_config")
      .update({ ai_enhancement_status: "in_progress", updated_at: now })
      .eq("tenant_id", tenantId);
  } catch {
    /* column not yet migrated — skip */
  }

  try {
    // Snapshot the variant and site config revision BEFORE calling Gemini so
    // an async response never overwrites a newer template/variant selection.
    const { data: initialVariantRow, error: initialVariantError } =
      await supabase
        .from("tenant_site_variants")
        .select("id, status, template_slug, updated_at")
        .eq("tenant_id", tenantId)
        .eq("variant_index", tier1.variantIndex)
        .maybeSingle();

    if (initialVariantError) {
      throw new Error(
        `Failed to load variant state before Tier 2: ${initialVariantError.message}`,
      );
    }

    const variantSnap = initialVariantRow as {
      id?: string;
      status?: string;
      template_slug?: string;
      updated_at?: string | null;
    } | null;

    if (
      !variantSnap ||
      variantSnap.status !== "selected" ||
      variantSnap.template_slug !== tier1.templateSlug
    ) {
      console.warn(
        `[WaaS] Tier 2 skipped for tenant ${tenantId}: variant ${tier1.variantIndex} (${tier1.templateSlug}) is no longer selected`,
      );
      return;
    }

    const expectedVariantUpdatedAt =
      typeof variantSnap.updated_at === "string"
        ? variantSnap.updated_at
        : null;

    let matchClientSelectedSlug = true;
    let configSnapRes = await supabase
      .from("tenant_site_config")
      .select("id, template_id, client_selected_template_slug, updated_at")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (
      configSnapRes.error &&
      parseMissingConfigColumn(configSnapRes.error.message ?? "") ===
        "client_selected_template_slug"
    ) {
      matchClientSelectedSlug = false;
      configSnapRes = await supabase
        .from("tenant_site_config")
        .select("id, template_id, updated_at")
        .eq("tenant_id", tenantId)
        .maybeSingle();
    }

    if (configSnapRes.error) {
      throw new Error(
        `Failed to load site config before Tier 2: ${configSnapRes.error.message}`,
      );
    }

    const configSnap = configSnapRes.data as {
      id?: string;
      template_id?: string | null;
      client_selected_template_slug?: string | null;
      updated_at?: string | null;
    } | null;

    if (!configSnap) {
      throw new Error(
        `Missing tenant_site_config row for tenant ${tenantId} before Tier 2`,
      );
    }

    const expectedConfigUpdatedAt =
      typeof configSnap.updated_at === "string" ? configSnap.updated_at : null;
    const expectedTemplateId =
      typeof configSnap.template_id === "string"
        ? configSnap.template_id
        : null;
    const expectedClientSelectedSlug =
      typeof configSnap.client_selected_template_slug === "string"
        ? configSnap.client_selected_template_slug
        : null;

    const prompt = buildGeminiPrompt(profile, template, tier1);

    const response = await fetch(
      `${GEMINI_API_BASE}/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.55,
            maxOutputTokens: 8192,
            responseMimeType: "application/json",
          },
        }),
      },
    );

    if (!response.ok) throw new Error(`Gemini HTTP ${response.status}`);

    const data = (await response.json()) as Record<string, unknown>;
    const text = (
      (data?.candidates as Array<Record<string, unknown>> | undefined)?.[0]
        ?.content as Record<string, unknown> | undefined
    )?.parts
      ? (
          (
            (data?.candidates as Array<Record<string, unknown>>)[0]
              .content as Record<string, unknown>
          ).parts as Array<Record<string, unknown>>
        )[0]?.text
      : undefined;

    if (typeof text !== "string" || !text.trim()) {
      throw new Error("Gemini returned empty response");
    }

    // Parse and validate
    const cleaned = text.trim().replace(/```json\n?|\n?```/g, "");
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;

    const enhancedSections = sanitizeSections(parsed.sections ?? parsed);
    if (enhancedSections.length < 3) {
      throw new Error("Gemini returned fewer than 3 sections — discarding");
    }

    // Re-verify that active site config has not changed while Gemini was
    // running before modifying tenant_site_variants.
    const { data: currentConfigRow, error: currentConfigError } = await supabase
      .from("tenant_site_config")
      .select(
        matchClientSelectedSlug
          ? "id, template_id, client_selected_template_slug, updated_at"
          : "id, template_id, updated_at",
      )
      .eq("tenant_id", tenantId)
      .maybeSingle();

    if (currentConfigError) {
      throw new Error(
        `Failed to verify site config revision after Tier 2: ${currentConfigError.message}`,
      );
    }

    const curCfg = currentConfigRow as {
      template_id?: string | null;
      client_selected_template_slug?: string | null;
      updated_at?: string | null;
    } | null;
    const curUpdatedAt =
      typeof curCfg?.updated_at === "string" ? curCfg.updated_at : null;
    const curTemplateId =
      typeof curCfg?.template_id === "string" ? curCfg.template_id : null;
    const curClientSlug =
      typeof curCfg?.client_selected_template_slug === "string"
        ? curCfg.client_selected_template_slug
        : null;

    if (
      !curCfg ||
      curUpdatedAt !== expectedConfigUpdatedAt ||
      curTemplateId !== expectedTemplateId ||
      (matchClientSelectedSlug && curClientSlug !== expectedClientSelectedSlug)
    ) {
      console.warn(
        `[WaaS] Tier 2 skipped sync for tenant ${tenantId}: active site config changed while enhancement was running`,
      );
      return;
    }

    // Guarded persist on tenant_site_variants — only updates if the same Tier 1
    // variant is still selected and unchanged.
    const enhancedNow = new Date().toISOString();
    const normalizedEnhanced = normalizeOrder(enhancedSections);

    let variantUpdateQuery = supabase
      .from("tenant_site_variants")
      .update({
        sections_json: normalizedEnhanced,
        variant_label:
          typeof parsed.variantLabel === "string"
            ? parsed.variantLabel
            : tier1.variantLabel,
        variant_rationale:
          typeof parsed.variantRationale === "string"
            ? parsed.variantRationale
            : tier1.variantRationale,
        generation_notes: "tier2_gemini",
        updated_at: enhancedNow,
      })
      .eq("tenant_id", tenantId)
      .eq("variant_index", tier1.variantIndex)
      .eq("status", "selected")
      .eq("template_slug", tier1.templateSlug);

    variantUpdateQuery =
      expectedVariantUpdatedAt === null
        ? variantUpdateQuery.is("updated_at", null)
        : variantUpdateQuery.eq("updated_at", expectedVariantUpdatedAt);

    const { data: updatedVariants, error: variantUpdateError } =
      await variantUpdateQuery.select("id");

    if (variantUpdateError) {
      throw new Error(
        `Failed to persist enhanced variant: ${variantUpdateError.message}`,
      );
    }
    if (!Array.isArray(updatedVariants) || updatedVariants.length === 0) {
      console.warn(
        `[WaaS] Tier 2 skipped sync for tenant ${tenantId}: variant ${tier1.variantIndex} changed while enhancement was running`,
      );
      return;
    }

    // Guarded sync on tenant_site_config — only updates active_sections_json if
    // the config revision is still the same one Tier 2 started from.
    const configResult = await updateTenantSiteConfigGuarded(supabase, {
      tenantId,
      payload: {
        active_sections_json: normalizedEnhanced,
        ai_enhancement_completed_at: enhancedNow,
        ai_enhancement_status: "completed",
        updated_at: enhancedNow,
      },
      expectedUpdatedAt: expectedConfigUpdatedAt,
      expectedTemplateId,
      expectedClientSelectedSlug,
      matchClientSelectedSlug,
    });

    if (configResult.status === "conflict") {
      // Config changed concurrently between pre-check and update; revert the
      // variant write best-effort so neither store diverges from the newer selection.
      try {
        await supabase
          .from("tenant_site_variants")
          .update({
            sections_json: tier1.sections,
            variant_label: tier1.variantLabel,
            variant_rationale: tier1.variantRationale,
            generation_notes: "tier1_deterministic",
            updated_at: expectedVariantUpdatedAt ?? enhancedNow,
          })
          .eq("tenant_id", tenantId)
          .eq("variant_index", tier1.variantIndex)
          .eq("updated_at", enhancedNow);
      } catch {
        /* best-effort rollback */
      }
      console.warn(
        `[WaaS] Tier 2 skipped sync for tenant ${tenantId}: site config changed concurrently`,
      );
      return;
    }

    if (configResult.status === "error") {
      // Revert the variant write best-effort so variant and active config stay
      // in sync, then enter the failure handler.
      try {
        await supabase
          .from("tenant_site_variants")
          .update({
            sections_json: tier1.sections,
            variant_label: tier1.variantLabel,
            variant_rationale: tier1.variantRationale,
            generation_notes: "tier1_deterministic",
            updated_at: expectedVariantUpdatedAt ?? enhancedNow,
          })
          .eq("tenant_id", tenantId)
          .eq("variant_index", tier1.variantIndex)
          .eq("updated_at", enhancedNow);
      } catch {
        /* best-effort rollback */
      }
      throw new Error(
        `Failed to persist enhanced site config: ${configResult.message}`,
      );
    }
  } catch {
    // Record failure (schema-gap safe)
    try {
      await supabase
        .from("tenant_site_config")
        .update({
          ai_enhancement_status: "failed",
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId);
    } catch {
      /* column not yet migrated — skip */
    }
  }
}
