import {
  applyTenantContextToSections,
  findTemplateBySlug,
  getTemplate,
  resolveTenantClaimAuthority,
  ALL_TEMPLATES,
} from "@/lib/waas/templates/registry";
import {
  applyExistingBentoConfigToSections,
  gateVariantMetadataText,
} from "@/lib/waas/services/generate-site-content";
import {
  ensureSiteTemplateRecord,
  extractSelectedTemplateSlugFromBrandConfig,
  upsertTenantSiteConfigWithFallback,
  type SiteTemplateDbClient,
} from "@/lib/waas/templates/site-template-db";
import { recommendTemplates } from "@/lib/waas/services/template-recommender";
import { getContentPack } from "@/lib/waas/content-packs";
import type { WaasTenant, GeneratedSiteVariant } from "@/lib/waas/types";
import type {
  SiteTemplate,
  AboutSectionContent,
} from "@/lib/waas/templates/types";
import {
  getAdminClient,
  asRecord,
  cloneSections,
  upsertSection,
  normalizeOrder,
} from "./_shared";
import { buildProfile } from "./profile";
import {
  buildFaqContent,
  buildProcessContent,
  getStrategyDirectives,
} from "./section-builders";
import { buildInitialSiteTier2Context } from "./tier2";

// ---------------------------------------------------------------------------
// Tier 1 — Deterministic build
// ---------------------------------------------------------------------------

/**
 * Variant slot used by the deterministic Tier 1 build.
 *
 * `tenant_site_variants.variant_index` has CHECK (variant_index BETWEEN 1 AND 3)
 * (migration 015). The previous value, 0, violated it, so every Tier 1 persist
 * threw and the tenant was marked `ai_enhancement_status = 'failed'`.
 */
export const TIER1_VARIANT_INDEX = 1;

export function buildTier1Variant(
  tenant: WaasTenant,
  template: SiteTemplate,
): GeneratedSiteVariant {
  const profile = buildProfile(tenant);
  const strategy = template.seo_strategy;
  const directives = getStrategyDirectives(strategy, profile);

  // ── Service items ────────────────────────────────────────────────────────────────────────────
  // Prefer rich pack descriptions when service titles match pack defaults;
  // fall back to generic description for custom tenant-supplied services.
  const pack = getContentPack(profile.trade);
  const packServiceMap = new Map(
    pack.defaultServices.map((s) => [s.title.toLowerCase(), s.description]),
  );

  const services =
    profile.services.length > 0
      ? profile.services.slice(0, 12).map((title) => ({
          title,
          description:
            packServiceMap.get(title.toLowerCase()) ??
            `${title} provided by ${profile.businessName} in ${profile.location}.`,
        }))
      : undefined;

  // ── Hero copy enrichment ────────────────────────────────────────────────────────────────────────
  // Pack provides strategy-keyed hero copy patterns.  We use the pack's
  // eyebrow as a richer location-aware eyebrow when the tenant has no tagline.
  const packHero =
    pack.heroCopyPatterns[strategy as keyof typeof pack.heroCopyPatterns] ??
    pack.heroCopyPatterns["standard"];

  const heroEyebrow =
    directives.heroEyebrow !== `${profile.trade} — ${profile.location}` &&
    directives.heroEyebrow !== `${profile.trade} Experts`
      ? directives.heroEyebrow // strategy directive wins if it's specific
      : packHero
        ? `${packHero.eyebrow} — ${profile.location}`
        : directives.heroEyebrow;

  const aboutContent: AboutSectionContent = {
    eyebrow: "About Us",
    headline: `Why ${profile.businessName}?`,
    body: profile.aboutNarrative,
    highlights: profile.valuePropositions.slice(0, 4),
  };

  let sections = cloneSections(template.default_layout_json);

  // ── Hero ─────────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "hero", {
    enabled: true,
    content: {
      eyebrow: heroEyebrow,
      headline: profile.usp,
      subheadline: `${directives.heroPreamble}${
        profile.tagline
          ? profile.tagline
          : `Serving ${profile.location} — ${profile.businessName} delivers reliable results.`
      }`,
      primaryCtaLabel: profile.primaryCta,
    },
  });

  // ── Services ────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "services", {
    enabled: true,
    content: {
      eyebrow: directives.servicesEyebrow,
      headline: profile.tradeDisplayName,
      subheadline: `Built for ${profile.targetAudience} in ${profile.location}.`,
      items: services,
    },
  });

  // ── Trust ───────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "trust", {
    enabled: true,
    content: {
      headline: directives.trustHeadline,
      subheadline:
        profile.valuePropositions[0] ?? profile.trustSignals[0] ?? undefined,
      items: profile.trustSignals.map((signal) => ({ title: signal })),
    },
  });

  // ── About ──────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "about", {
    enabled: true,
    content: aboutContent,
  });

  // ── FAQ ──────────────────────────────────────────────────────────────────────────────────────────────
  // Always populate content; let template default determine enabled/disabled
  sections = upsertSection(sections, "faq", {
    content: buildFaqContent(profile, strategy),
  });

  // ── How It Works ─────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "how-it-works", {
    content: buildProcessContent(profile, strategy),
  });

  // ── Reviews ─────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "reviews", {
    enabled: true,
    content: {
      headline: "What Our Customers Say",
      subheadline: "Hear from the customers we have served.",
    },
  });

  // ── Booking ────────────────────────────────────────────────────────────────────────────────────────
  sections = upsertSection(sections, "booking", {
    enabled: true,
    content: {
      eyebrow: directives.bookingEyebrow,
      headline: directives.bookingHeadline,
      subheadline: "Pick a time that works for you — we handle the rest.",
      primaryCtaLabel: profile.primaryCta,
    },
  });

  // Build label and rationale from template metadata (honest pre-AI Tier 1 state)
  const rawVariantLabel = `${template.name} — ${profile.trade}`;
  const rawVariantRationale = [
    `Deterministic starter build (Tier 1, pre-AI) using the "${template.name}" template (${template.seo_strategy} SEO strategy).`,
    template.mood ? `Aesthetic: ${template.mood}.` : "",
    `Tuned for ${profile.trade} businesses in ${profile.location}. AI copy polish runs after launch payment (Tier 2).`,
  ]
    .filter(Boolean)
    .join(" ");

  // Apply tenant-entered Bento fields and gate Tier 1 sections + variant
  // metadata through the same shared claim-authority derivation used by
  // Tier 2 and variant generation BEFORE persistence so a business-hours
  // tenant's first-persisted variant carries no ungated 24/7 or same-day
  // assertions while preserving tenant-entered Bento values.
  const orderedSections = normalizeOrder(sections);
  const { tenantContext, existingBento } = buildInitialSiteTier2Context(
    tenant,
    orderedSections,
  );
  const sectionsWithExistingBento = applyExistingBentoConfigToSections(
    orderedSections,
    existingBento,
  );
  const gatedSections = applyTenantContextToSections(
    sectionsWithExistingBento,
    tenantContext,
    existingBento?.operatingHours,
  );
  const { allow247, allowSameDay } = resolveTenantClaimAuthority(
    tenantContext,
    existingBento?.operatingHours,
  );
  const variantLabel = gateVariantMetadataText(
    rawVariantLabel,
    "heading",
    allow247,
    allowSameDay,
  );
  const variantRationale = gateVariantMetadataText(
    rawVariantRationale,
    "body",
    allow247,
    allowSameDay,
  );

  return {
    variantIndex: TIER1_VARIANT_INDEX,
    variantLabel,
    variantRationale,
    templateSlug: template.slug,
    sections: gatedSections,
  };
}

// ---------------------------------------------------------------------------
// Resolve template — from stored selection, fallback to industry recommendation
// ONLY when no valid selection exists. Never treats legacy "default" as a real
// template selection.
// ---------------------------------------------------------------------------

export async function resolveTemplate(
  tenantId: string,
  tenant: WaasTenant,
  supabaseClient?: SiteTemplateDbClient,
): Promise<SiteTemplate> {
  // 1. Try to read the client's explicit selection from tenant_site_config
  //    (and any linked site_templates row) first.
  let linkedSlug: string | null = null;
  try {
    const supabase = supabaseClient ?? getAdminClient();
    const { data: configRow } = await supabase
      .from("tenant_site_config")
      .select("client_selected_template_slug, site_templates(slug)")
      .eq("tenant_id", tenantId)
      .maybeSingle();

    const row = configRow as
      | (Record<string, unknown> & {
          site_templates?: { slug?: string | null } | null;
        })
      | null;

    const storedSlug =
      typeof row?.client_selected_template_slug === "string"
        ? row.client_selected_template_slug
        : null;
    const matchedStored = findTemplateBySlug(storedSlug);
    if (matchedStored) {
      return matchedStored;
    }

    linkedSlug =
      typeof row?.site_templates?.slug === "string"
        ? row.site_templates.slug
        : null;
  } catch {
    // DB unavailable — fall through to brand_config / recommendation
  }

  // 2. Check durable selection stored on tenants.brand_config during Step 4/5
  const brandSlug = extractSelectedTemplateSlugFromBrandConfig(
    tenant.brand_config,
  );
  const matchedBrand = findTemplateBySlug(brandSlug);
  if (matchedBrand) {
    return matchedBrand;
  }

  // 3. Check linked site_templates.slug if it's a real registered template
  const matchedLinked = findTemplateBySlug(linkedSlug);
  if (matchedLinked) {
    return matchedLinked;
  }

  // 4. Industry recommendation fallback (ONLY when no selection was ever made)
  const brand = asRecord(tenant.brand_config);
  const recommendations = await recommendTemplates(
    {
      businessName:
        typeof brand.business_name === "string"
          ? brand.business_name
          : "Business",
      industry: tenant.primary_trade ?? tenant.target_industry ?? null,
      location: tenant.target_location ?? null,
      usp: tenant.usp ?? null,
      financingEnabled: Boolean(tenant.financing_enabled),
      hasBooking: Boolean(tenant.calendly_url),
      tone: typeof brand.tone === "string" ? brand.tone : null,
    },
    ALL_TEMPLATES,
  ).catch(() => []);

  if (recommendations.length > 0) {
    const matchedRec = findTemplateBySlug(recommendations[0].templateSlug);
    if (matchedRec) {
      return matchedRec;
    }
  }

  // 5. Hard fallback — 'modern' (only when nothing selected and recommender empty)
  return getTemplate("modern");
}

// ---------------------------------------------------------------------------
// Persist Tier 1 variant to tenant_site_variants AND unify tenant_site_config
// (the single source of truth read by _sites renderer and deploy readiness).
// ---------------------------------------------------------------------------

export async function persistTier1Variant(
  tenantId: string,
  variant: GeneratedSiteVariant,
  supabaseClient?: SiteTemplateDbClient,
): Promise<void> {
  const supabase = supabaseClient ?? getAdminClient();
  const now = new Date().toISOString();

  const { error: upsertError } = await supabase
    .from("tenant_site_variants")
    .upsert(
      {
        tenant_id: tenantId,
        variant_index: variant.variantIndex,
        variant_label: variant.variantLabel,
        variant_rationale: variant.variantRationale,
        template_slug: variant.templateSlug,
        sections_json: variant.sections,
        generation_notes: "tier1_deterministic",
        status: "selected",
        generated_at: now,
        updated_at: now,
      },
      { onConflict: "tenant_id,variant_index" },
    );

  if (upsertError) {
    const msg = upsertError.message ?? "";
    const isSchemaGap =
      /could not find.*table.*tenant_site_variants/i.test(msg) ||
      /relation.*tenant_site_variants.*does not exist/i.test(msg);
    if (!isSchemaGap) {
      throw new Error(upsertError.message);
    }
  }

  // Ensure the selected template exists in `site_templates` so `template_id`
  // is properly linked on `tenant_site_config` (auto-seeding PR #92 templates
  // when absent instead of leaving template_id null or pointing to "default").
  const templateRecord = await ensureSiteTemplateRecord(
    supabase,
    variant.templateSlug,
  );

  // Unify store: write the built sections, linked template_id, selected slug,
  // and build completion timestamp to `tenant_site_config` so the renderer,
  // client portal, and computeDeployReadiness all see the exact same build.
  const configPayload: Record<string, unknown> = {
    tenant_id: tenantId,
    active_sections_json: variant.sections,
    initial_build_completed_at: now,
    updated_at: now,
  };

  if (templateRecord?.id) {
    configPayload.template_id = templateRecord.id;
  }

  const validSlug =
    templateRecord?.slug ?? findTemplateBySlug(variant.templateSlug)?.slug;
  if (validSlug) {
    configPayload.client_selected_template_slug = validSlug;
  }

  const { error: configError } = await upsertTenantSiteConfigWithFallback(
    supabase,
    configPayload,
  );
  if (configError) {
    throw new Error(
      `Failed to persist tenant_site_config for tenant ${tenantId}: ${configError.message}`,
    );
  }
}
