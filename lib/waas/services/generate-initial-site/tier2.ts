import type { GeneratedSiteVariant, WaasTenant } from "@/lib/waas/types";
import type {
  SectionConfig,
  SiteTemplate,
  SeoStrategy,
} from "@/lib/waas/templates/types";
import {
  applyTenantContextToSections,
  extractStoredBentoOperatingHours,
  extractTenantSectionContext,
  resolveTenantClaimAuthority,
  type TenantClaimAuthority,
  type TenantSectionContext,
} from "@/lib/waas/templates/registry";
import {
  extractBentoConfigFromSections,
  extractExistingBentoConfig,
  gateVariantMetadataText,
  sanitizeSections as sanitizeGeneratedSections,
  type ExistingBentoConfig,
} from "@/lib/waas/services/generate-site-content";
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
  claimAuthority: TenantClaimAuthority,
  serviceAreaOverride?: string | null,
): string {
  const { allow247, allowSameDay, effectiveOperatingHours } = claimAuthority;

  const emergencyInstruction =
    allow247 && allowSameDay
      ? 'Use urgency language throughout: "fast", "24/7", "same-day". Every CTA must convey immediacy. Hero headline must include a strong availability signal.'
      : allow247
        ? 'Use urgency language throughout: "fast", "24/7", "urgent". Every CTA must convey immediacy without claiming same-day resolution unless explicitly stated. Hero headline must include a strong availability signal.'
        : allowSameDay
          ? 'Use urgency language throughout: "fast", "prompt", "same-day". Every CTA must convey immediacy without claiming 24/7 availability. Hero headline must include a strong availability signal.'
          : 'Use urgency language throughout: "fast", "prompt", "priority". Every CTA must convey immediacy without claiming 24/7 or same-day availability. Hero headline must include a strong availability signal.';

  const strategyInstructions: Record<SeoStrategy, string> = {
    "local-service":
      'Weight "[City] [Trade]" keyword clusters throughout headlines and subheadlines. Ensure NAP-style information is present in the hero and about sections.',
    "trust-authority":
      "Emphasise credentials, certifications, years of experience, and E-E-A-T signals. Every section should reinforce expertise and trustworthiness.",
    "visual-portfolio":
      "Lead with project outcomes and visual language. Hero and services copy should invoke imagery of completed work and transformation.",
    emergency: emergencyInstruction,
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
    "Never populate bento-emergency config.brands, config.responseMinutes, or config.dispatchFee unless explicitly provided by the business.",
    !allow247
      ? "Do NOT claim 24/7 availability, 24-hour service, day-and-night response, or any-time availability (even if the template is named '24/7 Response'). Use neutral emergency/urgent copy that respects the business's actual operating hours."
      : "",
    !allowSameDay
      ? "Do NOT claim same-day resolution or same-day availability unless explicitly stated by the business."
      : "",
    "",
    `SEO strategy: ${template.seo_strategy}`,
    strategyInstructions[template.seo_strategy],
    toneInstructions,
    "",
    `Business name: ${profile.businessName}`,
    `Trade: ${profile.trade}`,
    `Location: ${profile.location}`,
    `Service area: ${serviceAreaOverride || profile.serviceArea}`,
    effectiveOperatingHours
      ? `Operating hours: ${effectiveOperatingHours}`
      : "",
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

function resolveTier2TenantContext(
  profile: GenerationProfile | null,
  tier1Sections: SectionConfig[] | null,
  explicitTenantContext?: TenantSectionContext | null,
): TenantSectionContext | undefined {
  if (explicitTenantContext) return explicitTenantContext;
  if (!profile) return undefined;

  const profileRec = profile as unknown as Record<string, unknown>;
  const locationTrimmed =
    typeof profile.location === "string" ? profile.location.trim() : "";
  const targetLocation =
    locationTrimmed && locationTrimmed.toLowerCase() !== "your local area"
      ? locationTrimmed
      : null;

  const areaTrimmed =
    typeof profile.serviceArea === "string" ? profile.serviceArea.trim() : "";
  const distinctServiceArea =
    areaTrimmed &&
    areaTrimmed.toLowerCase() !== "your local area" &&
    areaTrimmed !== locationTrimmed
      ? areaTrimmed
      : null;

  // Exclude SEO keyPhrases: only non-SEO tenant claim fields and authoritative
  // operating hours may influence claim authority.
  const extracted = extractTenantSectionContext({
    operatingHours: profileRec.operatingHours,
    operating_hours: profileRec.operating_hours,
    businessHours: profileRec.businessHours,
    business_hours: profileRec.business_hours,
    hours: profileRec.hours,
    serviceArea: distinctServiceArea,
    targetLocation,
    usp: profile.usp,
    brand_config: {
      tagline: profile.tagline,
      content: {
        usp: profile.usp,
        primary_cta: profile.primaryCta,
        about_narrative: profile.aboutNarrative,
        value_propositions: profile.valuePropositions,
      },
    },
  });

  // Reconcile against Tier 1's stored non-legacy bento operatingHours fallback
  // via the single shared claim-authority derivation.
  const fallbackHours = extractStoredBentoOperatingHours(tier1Sections);
  const authority = resolveTenantClaimAuthority(extracted, fallbackHours);
  return {
    ...extracted,
    claims247: authority.allow247,
    claimsSameDay: authority.allowSameDay,
  };
}

export interface InitialSiteTier2Context {
  tenantContext: TenantSectionContext;
  existingBento: ExistingBentoConfig | null;
}

/**
 * Build the Tier 2 tenant context and existing Bento config from the full
 * `WaasTenant` record (plus Tier 1 sections fallback) using the exact same
 * shared extractors (`extractTenantSectionContext` and
 * `extractExistingBentoConfig`) as `generate-site-content.ts`, so initial-site
 * Tier 2 enhancement and admin variant generation pass identical context for
 * the same tenant.
 */
export function buildInitialSiteTier2Context(
  tenant: WaasTenant,
  tier1Sections?: SectionConfig[] | null,
): InitialSiteTier2Context {
  const tenantContext = extractTenantSectionContext(tenant);
  const tenantBento = extractExistingBentoConfig(tenant);
  const existingBento = tenantBento
    ? extractExistingBentoConfig(tenant, {
        existingBentoConfig: tenantBento,
        existingSections: tier1Sections ?? null,
      })
    : extractBentoConfigFromSections(tier1Sections);
  return {
    tenantContext,
    existingBento,
  };
}

export interface SanitizeTier2Options {
  tenantContext?: TenantSectionContext | null;
  existingBento?: ExistingBentoConfig | null;
  tier1Sections?: SectionConfig[] | null;
  profile?: GenerationProfile | null;
}

/**
 * Sanitize Tier 2 Gemini sections using the exact same shared sanitizer and
 * claim-authority gating used by `generateSiteVariants`:
 *   - Strips fabricated review data and AI-invented `bento-emergency`
 *     `brands`, `responseMinutes`, `dispatchFee`, `operatingHours`, and
 *     `serviceArea` unless backed by tenant-entered data (`existingBento`),
 *     while preserving legitimate section config fields.
 *   - Applies `applyTenantContextToSections` (which delegates to the shared
 *     `resolveTenantClaimAuthority` derivation) so 24/7 and same-day claims
 *     are neutralized unless authorized.
 */
export function sanitizeTier2Sections(
  value: unknown,
  options: SanitizeTier2Options = {},
): SectionConfig[] {
  const existingBento =
    options.existingBento !== undefined
      ? options.existingBento
      : extractBentoConfigFromSections(options.tier1Sections);
  const tenantContext = resolveTier2TenantContext(
    options.profile ?? null,
    options.tier1Sections ?? null,
    options.tenantContext,
  );
  const sanitized = sanitizeGeneratedSections(value, existingBento);
  return applyTenantContextToSections(
    sanitized,
    tenantContext,
    existingBento?.operatingHours,
  );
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
  tenantContext?: TenantSectionContext,
  existingBento?: ExistingBentoConfig | null,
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

    const resolvedExistingBento =
      existingBento !== undefined
        ? existingBento
        : extractBentoConfigFromSections(tier1.sections);
    const resolvedTenantContext = resolveTier2TenantContext(
      profile,
      tier1.sections,
      tenantContext,
    );
    const claimAuthority = resolveTenantClaimAuthority(
      resolvedTenantContext,
      resolvedExistingBento?.operatingHours,
    );

    const prompt = buildGeminiPrompt(
      profile,
      template,
      tier1,
      claimAuthority,
      resolvedTenantContext?.serviceArea,
    );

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

    const enhancedSections = sanitizeTier2Sections(parsed.sections ?? parsed, {
      tenantContext: resolvedTenantContext,
      existingBento: resolvedExistingBento,
      tier1Sections: tier1.sections,
      profile,
    });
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

    const rawVariantLabel =
      typeof parsed.variantLabel === "string" && parsed.variantLabel.trim()
        ? parsed.variantLabel.trim()
        : tier1.variantLabel;
    const rawVariantRationale =
      typeof parsed.variantRationale === "string" &&
      parsed.variantRationale.trim()
        ? parsed.variantRationale.trim()
        : tier1.variantRationale;

    let variantUpdateQuery = supabase
      .from("tenant_site_variants")
      .update({
        sections_json: normalizedEnhanced,
        variant_label: gateVariantMetadataText(
          rawVariantLabel,
          "heading",
          claimAuthority.allow247,
          claimAuthority.allowSameDay,
        ),
        variant_rationale: gateVariantMetadataText(
          rawVariantRationale,
          "body",
          claimAuthority.allow247,
          claimAuthority.allowSameDay,
        ),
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
