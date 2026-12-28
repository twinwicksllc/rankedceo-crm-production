import { getContentPack } from "@/lib/waas/content-packs";
import { stripUnverifiedReviewData } from "@/lib/waas/reviews";
import type { GeneratedSiteVariant, WaasTenant } from "@/lib/waas/types";
import {
  LEGACY_BENTO_OPERATING_HOURS_DEFAULTS,
  LEGACY_BENTO_SERVICE_AREA_DEFAULTS,
  applyTenantContextToSections,
  extractTenantSectionContext,
  findTemplateBySlug,
  getTemplate,
  tenantClaims247,
  tenantClaimsSameDay,
  type TenantSectionContext,
} from "@/lib/waas/templates/registry";
import { extractSelectedTemplateSlugFromBrandConfig } from "@/lib/waas/templates/site-template-db";
import { assignMissingIds } from "@/lib/waas/sections/section-ids";
import type {
  AboutSectionContent,
  FAQSectionContent,
  HowItWorksSectionContent,
  SectionConfig,
  SectionId,
} from "@/lib/waas/templates/types";

const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta";
const GEMINI_MODEL = "gemini-2.5-pro";
const PACK_DEFAULT_RESPONSE_MINUTES = 45;
const PACK_DEFAULT_DISPATCH_FEE = 89;

export interface ExistingBentoConfig {
  brands?: string[] | string;
  responseMinutes?: number;
  dispatchFee?: number;
  operatingHours?: string;
  serviceArea?: string;
}

export interface GenerateSiteVariantsOptions {
  existingSections?: SectionConfig[] | null;
  existingBentoConfig?: ExistingBentoConfig | null;
}

export type ExistingVariantInput =
  | SectionConfig[]
  | GenerateSiteVariantsOptions
  | null
  | undefined;

interface GenerationProfile {
  businessName: string;
  trade: string;
  industry: string;
  location: string;
  usp: string;
  tagline: string;
  primaryCta: string;
  hasCustomPrimaryCta: boolean;
  aboutNarrative: string;
  valuePropositions: string[];
  keyPhrases: string[];
  targetAudience: string;
  tone: string;
  serviceArea: string;
  operatingHours: string | null;
  services: string[];
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

function parseOptionalNumber(value: unknown, minValue: number): number | null {
  if (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= minValue
  ) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed) && parsed >= minValue) {
      return parsed;
    }
  }
  return null;
}

function normalizeBrandList(value: unknown): string[] {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function cloneStoredBrands(value: string[] | string): string[] | string {
  return Array.isArray(value) ? [...value] : value;
}

function isPackDefaultBrands(
  value: unknown,
  packDefaultBrands: string[],
): boolean {
  if (packDefaultBrands.length === 0) return false;
  const candidate = normalizeBrandList(value)
    .map((brand) => brand.toLowerCase())
    .sort();
  if (candidate.length === 0) return false;
  const packNorm = packDefaultBrands
    .map((brand) => brand.trim().toLowerCase())
    .filter(Boolean)
    .sort();
  if (candidate.length !== packNorm.length) return false;
  return candidate.every((brand, index) => brand === packNorm[index]);
}

function isPackDefaultResponseMinutes(value: unknown): boolean {
  return (
    parseOptionalNumber(value, 1) === PACK_DEFAULT_RESPONSE_MINUTES
  );
}

function isPackDefaultDispatchFee(value: unknown): boolean {
  return parseOptionalNumber(value, 0) === PACK_DEFAULT_DISPATCH_FEE;
}

function extractBentoConfigFromRecord(
  raw: Record<string, unknown>,
): ExistingBentoConfig | null {
  const out: ExistingBentoConfig = {};
  let hasAny = false;

  if (Object.prototype.hasOwnProperty.call(raw, "brands")) {
    const normalized = normalizeBrandList(raw.brands);
    if (normalized.length > 0) {
      out.brands = Array.isArray(raw.brands)
        ? [...normalized]
        : typeof raw.brands === "string"
          ? raw.brands.trim()
          : normalized;
      hasAny = true;
    }
  }

  const responseMinutes = parseOptionalNumber(raw.responseMinutes, 1);
  if (responseMinutes !== null) {
    out.responseMinutes = responseMinutes;
    hasAny = true;
  }

  const dispatchFee = parseOptionalNumber(raw.dispatchFee, 0);
  if (dispatchFee !== null) {
    out.dispatchFee = dispatchFee;
    hasAny = true;
  }

  const operatingHours = nonEmptyString(raw.operatingHours);
  if (
    operatingHours &&
    !LEGACY_BENTO_OPERATING_HOURS_DEFAULTS.has(operatingHours)
  ) {
    out.operatingHours = operatingHours;
    hasAny = true;
  }

  const serviceArea = nonEmptyString(raw.serviceArea);
  if (serviceArea && !LEGACY_BENTO_SERVICE_AREA_DEFAULTS.has(serviceArea)) {
    out.serviceArea = serviceArea;
    hasAny = true;
  }

  return hasAny ? out : null;
}

function mergeBentoConfigs(
  ...configs: Array<ExistingBentoConfig | null | undefined>
): ExistingBentoConfig | null {
  const merged: ExistingBentoConfig = {};
  let hasAny = false;

  for (const cfg of configs) {
    if (!cfg) continue;
    if (cfg.brands !== undefined && merged.brands === undefined) {
      merged.brands = cloneStoredBrands(cfg.brands);
      hasAny = true;
    }
    if (
      cfg.responseMinutes !== undefined &&
      merged.responseMinutes === undefined
    ) {
      merged.responseMinutes = cfg.responseMinutes;
      hasAny = true;
    }
    if (cfg.dispatchFee !== undefined && merged.dispatchFee === undefined) {
      merged.dispatchFee = cfg.dispatchFee;
      hasAny = true;
    }
    if (
      cfg.operatingHours !== undefined &&
      merged.operatingHours === undefined
    ) {
      merged.operatingHours = cfg.operatingHours;
      hasAny = true;
    }
    if (cfg.serviceArea !== undefined && merged.serviceArea === undefined) {
      merged.serviceArea = cfg.serviceArea;
      hasAny = true;
    }
  }

  return hasAny ? merged : null;
}

/**
 * Extract stored tenant `bento-emergency` config fields (`brands`,
 * `responseMinutes`, `dispatchFee`, `operatingHours`, `serviceArea`) from
 * a stored `sections_json` / `active_sections_json` array.
 */
export function extractBentoConfigFromSections(
  sections?: unknown,
): ExistingBentoConfig | null {
  if (!Array.isArray(sections)) return null;
  for (const raw of sections) {
    if (!raw || typeof raw !== "object") continue;
    const section = raw as Record<string, unknown>;
    if (section.section !== "bento-emergency") continue;
    const extracted = extractBentoConfigFromRecord(asRecord(section.config));
    if (extracted) return extracted;
  }
  return null;
}

function resolveExistingBentoInput(
  existing?: ExistingVariantInput,
): ExistingBentoConfig | null {
  if (!existing) return null;
  if (Array.isArray(existing)) {
    return extractBentoConfigFromSections(existing);
  }
  const direct = existing.existingBentoConfig
    ? extractBentoConfigFromRecord(
        asRecord(existing.existingBentoConfig),
      )
    : null;
  const fromSections = extractBentoConfigFromSections(
    existing.existingSections,
  );
  return mergeBentoConfigs(direct, fromSections);
}

/**
 * Resolve any existing tenant-stored `bento-emergency` config from explicit
 * `existing` sections/options and, as fallback, from sections or bento config
 * attached to the `tenant` record itself.
 */
export function extractExistingBentoConfig(
  tenant: WaasTenant,
  existing?: ExistingVariantInput,
): ExistingBentoConfig | null {
  const fromArg = resolveExistingBentoInput(existing);
  const tenantRec = asRecord(tenant);
  const brand = asRecord(tenant.brand_config);
  const siteConfig = asRecord(tenantRec.site_config);
  const tenantSiteConfig = asRecord(tenantRec.tenant_site_config);

  return mergeBentoConfigs(
    fromArg,
    extractBentoConfigFromSections(tenantRec.active_sections_json),
    extractBentoConfigFromSections(tenantRec.sections_json),
    extractBentoConfigFromSections(siteConfig.active_sections_json),
    extractBentoConfigFromSections(tenantSiteConfig.active_sections_json),
    extractBentoConfigFromSections(brand.active_sections_json),
    extractBentoConfigFromSections(brand.sections_json),
    extractBentoConfigFromRecord(asRecord(brand.bento_emergency)),
    extractBentoConfigFromRecord(asRecord(brand.bento_config)),
  );
}

function applyExistingBentoConfigToSections(
  sections: SectionConfig[],
  existingBento: ExistingBentoConfig | null,
): SectionConfig[] {
  if (!existingBento) return sections;

  return sections.map((section) => {
    if (section.section !== "bento-emergency") return section;
    const nextConfig: Record<string, unknown> = { ...section.config };
    if (existingBento.brands !== undefined) {
      nextConfig.brands = cloneStoredBrands(existingBento.brands);
    }
    if (existingBento.responseMinutes !== undefined) {
      nextConfig.responseMinutes = existingBento.responseMinutes;
    }
    if (existingBento.dispatchFee !== undefined) {
      nextConfig.dispatchFee = existingBento.dispatchFee;
    }
    if (existingBento.operatingHours !== undefined) {
      nextConfig.operatingHours = existingBento.operatingHours;
    }
    if (existingBento.serviceArea !== undefined) {
      nextConfig.serviceArea = existingBento.serviceArea;
    }
    return {
      ...section,
      config: nextConfig,
    };
  });
}

function extractItemString(entry: unknown): string | null {
  if (typeof entry === "string") {
    const cleaned = entry.replace(/^[-•*]\s+/, "").trim();
    return cleaned || null;
  }
  if (entry && typeof entry === "object" && !Array.isArray(entry)) {
    const rec = entry as Record<string, unknown>;
    for (const key of ["title", "name", "label", "service"]) {
      const candidate = rec[key];
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
    }
  }
  return null;
}

function dedupeCaseInsensitive(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function extractList(value: unknown): string[] {
  if (typeof value === "string") {
    const items = value
      .split(/[\n,;|]/)
      .map((item) => item.replace(/^[-•*]\s+/, "").trim())
      .filter(Boolean);
    return dedupeCaseInsensitive(items);
  }
  if (Array.isArray(value)) {
    const items = value
      .map(extractItemString)
      .filter((item): item is string => Boolean(item));
    return dedupeCaseInsensitive(items);
  }
  return [];
}

function extractTenantServices(tenant: WaasTenant): string[] {
  const tenantRec = asRecord(tenant);
  const brand = asRecord(tenant.brand_config);
  const content = asRecord(brand.content);
  const intake = asRecord(brand.intake_profile);

  const candidates: unknown[] = [
    intake.services_offered,
    intake.services,
    brand.services_offered,
    brand.services,
    brand.selected_services,
    content.services_offered,
    content.services,
    tenantRec.services_offered,
    tenantRec.services,
  ];

  for (const candidate of candidates) {
    const extracted = extractList(candidate);
    if (extracted.length > 0) {
      return extracted;
    }
  }

  return [];
}

function cloneSections(sections: SectionConfig[]): SectionConfig[] {
  return sections.map((section) => ({
    ...section,
    config: { ...section.config },
    content: section.content ? { ...section.content } : undefined,
  }));
}

function upsertSection(
  sections: SectionConfig[],
  section: SectionId,
  patch: Partial<SectionConfig>,
): SectionConfig[] {
  const index = sections.findIndex((item) => item.section === section);
  if (index >= 0) {
    const existing = sections[index];
    const next: SectionConfig = {
      ...existing,
      ...patch,
      config: {
        ...existing.config,
        ...(patch.config ?? {}),
      },
    };
    sections[index] = next;
    return sections;
  }

  const nextOrder = Math.max(0, ...sections.map((item) => item.order)) + 1;
  sections.push({
    section,
    enabled: patch.enabled ?? true,
    order: patch.order ?? nextOrder,
    config: patch.config ?? {},
    content: patch.content,
  });
  return sections;
}

function normalizeOrder(sections: SectionConfig[]): SectionConfig[] {
  return assignMissingIds(
    [...sections]
      .sort((a, b) => a.order - b.order)
      .map((section, index) => ({ ...section, order: index + 1 })),
  );
}

export function buildProfile(tenant: WaasTenant): GenerationProfile {
  const brand = asRecord(tenant.brand_config);
  const content = asRecord(brand.content);
  const seo = asRecord(brand.seo);
  const intake = asRecord(brand.intake_profile);
  const contact = asRecord(brand.contact);

  const businessName =
    nonEmptyString(brand.business_name) ??
    nonEmptyString(tenant.legal_name) ??
    "Your Business";

  const trade =
    nonEmptyString(tenant.primary_trade) ??
    nonEmptyString(tenant.target_industry) ??
    "Local service";

  const resolvedCity =
    nonEmptyString(tenant.city) ?? nonEmptyString(contact.city);
  const resolvedState =
    nonEmptyString(tenant.state) ?? nonEmptyString(contact.state);
  const location =
    nonEmptyString(tenant.target_location) ??
    ([resolvedCity, resolvedState].filter(Boolean).join(", ") ||
      "your local area");

  const targetAudience =
    nonEmptyString(intake.target_audience) ??
    nonEmptyString(brand.target_audience) ??
    nonEmptyString(content.target_audience) ??
    "Homeowners and local businesses";

  const tenantContext = extractTenantSectionContext(tenant);

  return {
    businessName,
    trade,
    industry: nonEmptyString(tenant.target_industry) ?? trade,
    location,
    usp:
      nonEmptyString(tenant.usp) ??
      nonEmptyString(content.usp) ??
      "Trusted local service with fast response",
    tagline: nonEmptyString(brand.tagline) ?? "",
    primaryCta: nonEmptyString(content.primary_cta) ?? "Request Service",
    hasCustomPrimaryCta: Boolean(nonEmptyString(content.primary_cta)),
    aboutNarrative:
      nonEmptyString(content.about_narrative) ??
      `${businessName} helps customers in ${location} with reliable ${trade.toLowerCase()} services.`,
    valuePropositions: extractList(content.value_propositions),
    keyPhrases: extractList([
      ...extractList(seo.key_phrases),
      ...extractList(seo.target_keywords),
    ]),
    targetAudience,
    tone: nonEmptyString(brand.tone) ?? "Professional",
    serviceArea: tenantContext.serviceArea ?? location,
    operatingHours: tenantContext.operatingHours ?? null,
    services: extractTenantServices(tenant),
  };
}

function buildFaqContent(
  profile: GenerationProfile,
  templateSlug: string,
  allow247: boolean,
): FAQSectionContent {
  const propositions = profile.valuePropositions.slice(0, 3);
  const items = [
    ...(templateSlug === "emergency"
      ? [
          allow247
            ? {
                question: "Do you offer 24/7 emergency service?",
                answer: `Yes — ${profile.businessName} responds to emergency calls day and night.`,
              }
            : {
                question: "Do you handle emergencies?",
                answer:
                  "Call us and we'll help as quickly as we can during our business hours.",
              },
        ]
      : []),
    {
      question: `Do you offer ${profile.trade.toLowerCase()} service across ${profile.serviceArea}?`,
      answer: `Yes. We provide coverage across ${profile.serviceArea} and surrounding areas depending on project scope.`,
    },
    {
      question: "How soon can we get started?",
      answer:
        "We confirm availability quickly and align scheduling based on urgency and location.",
    },
    {
      question: "How do pricing and estimates work?",
      answer: "You receive clear scope and pricing details before work begins.",
    },
  ];

  if (propositions.length > 0) {
    items.push({
      question: "Why choose your team over competitors?",
      answer: propositions.join(" • "),
    });
  }

  return {
    eyebrow: "FAQ",
    headline: "Common Questions",
    intro: `Quick answers about our ${profile.trade.toLowerCase()} process.`,
    items,
  };
}

function buildProcessContent(
  profile: GenerationProfile,
  templateSlug: string,
  allowSameDay: boolean,
): HowItWorksSectionContent {
  if (templateSlug === "emergency") {
    return {
      eyebrow: "How It Works",
      headline: `Fast ${profile.trade} Process`,
      intro: "Simple steps from first call to completed repair.",
      steps: [
        {
          title: "Call Us",
          description: `Tell us what's happening in ${profile.location} so we can prioritize your request.`,
        },
        {
          title: "We Dispatch",
          description:
            "We confirm current availability and get a technician scheduled promptly.",
        },
        {
          title: allowSameDay ? "Same-Day Resolve" : "We Resolve It",
          description:
            "Our team completes the work and confirms everything meets expectations.",
        },
      ],
    };
  }

  return {
    eyebrow: "How It Works",
    headline: `A Clear ${profile.trade} Process`,
    intro: "Simple steps from first contact to final quality check.",
    steps: [
      {
        title: "Reach Out",
        description: `Tell us about your project and goals in ${profile.location}.`,
      },
      {
        title: "Plan & Quote",
        description: "We review options, timelines, and transparent pricing.",
      },
      {
        title: "Deliver",
        description:
          "Our team completes the work and confirms everything meets expectations.",
      },
    ],
  };
}

export function buildDeterministicVariants(
  profile: GenerationProfile,
  selectedTemplateSlug?: string | null,
  tenantContext?: TenantSectionContext,
  existing?: ExistingVariantInput,
): GeneratedSiteVariant[] {
  const existingBento = resolveExistingBentoInput(existing);
  const allow247 = tenantClaims247(tenantContext);
  const allowSameDay = tenantClaimsSameDay(tenantContext);
  const services =
    profile.services.length > 0
      ? profile.services
          .slice(0, 12)
          .map((service) => ({
            title: service,
            description: `${service} handled by trained professionals.`,
          }))
      : undefined;

  const aboutContent: AboutSectionContent = {
    eyebrow: "Our Story",
    headline: `Why ${profile.businessName} Exists`,
    body: profile.aboutNarrative,
    highlights: profile.valuePropositions.slice(0, 4),
  };

  const selectedTemplate = findTemplateBySlug(selectedTemplateSlug);

  // When the client selected a template, all variants derive from that
  // template (varying copy angle, never switching to an unrelated default).
  const commonPatches: Array<
    Partial<GeneratedSiteVariant> & {
      templateSlug: string;
      variantIndex: number;
      variantLabel: string;
      variantRationale: string;
    }
  > = selectedTemplate
    ? [
        {
          variantIndex: 1,
          variantLabel: `${selectedTemplate.name} — Conversion-First`,
          variantRationale: `Built on the selected "${selectedTemplate.name}" template, leading with USP and direct calls-to-action for high-intent visitors.`,
          templateSlug: selectedTemplate.slug,
        },
        {
          variantIndex: 2,
          variantLabel: `${selectedTemplate.name} — Brand Story`,
          variantRationale: `Built on the selected "${selectedTemplate.name}" template, highlighting credibility and narrative to build trust quickly.`,
          templateSlug: selectedTemplate.slug,
        },
        {
          variantIndex: 3,
          variantLabel: `${selectedTemplate.name} — Authority Process`,
          variantRationale: `Built on the selected "${selectedTemplate.name}" template, focusing on expertise, process clarity, and FAQ confidence builders.`,
          templateSlug: selectedTemplate.slug,
        },
      ]
    : [
        {
          variantIndex: 1,
          variantLabel: "Conversion-First",
          variantRationale:
            "Leads with USP and direct calls-to-action for high-intent visitors.",
          templateSlug: "bold",
        },
        {
          variantIndex: 2,
          variantLabel: "Brand Story",
          variantRationale:
            "Highlights credibility and narrative to build trust quickly.",
          templateSlug: "trust-first",
        },
        {
          variantIndex: 3,
          variantLabel: "Authority Process",
          variantRationale:
            "Focuses on expertise, process clarity, and FAQ confidence builders.",
          templateSlug: "modern",
        },
      ];

  return commonPatches.map((base) => {
    let sections = applyExistingBentoConfigToSections(
      cloneSections(getTemplate(base.templateSlug).default_layout_json),
      existingBento,
    );
    const isEmergency = base.templateSlug === "emergency";
    const emergencyCta = profile.hasCustomPrimaryCta
      ? profile.primaryCta
      : allow247
        ? "Book Now — Available 24/7"
        : "Book Now";
    const emergencyTitle = allow247
      ? `24/7 ${profile.trade} — ${profile.location}`
      : `${profile.trade} — ${profile.location}`;

    sections = upsertSection(sections, "hero", {
      enabled: true,
      content: {
        eyebrow: isEmergency ? emergencyTitle : profile.tone,
        headline: profile.usp,
        subheadline: isEmergency
          ? allow247
            ? `Reach us any time — we respond to ${profile.location} emergencies fast.`
            : `Serving ${profile.location}. ${profile.tagline || `${profile.businessName} responds to urgent requests during business hours.`}`
          : `Serving ${profile.location}. ${profile.tagline || `${profile.businessName} delivers reliable results.`}`,
        primaryCtaLabel: isEmergency ? emergencyCta : profile.primaryCta,
      },
    });

    sections = upsertSection(sections, "services", {
      enabled: true,
      content: {
        eyebrow: "Services",
        headline: `${profile.trade} Services`,
        subheadline: `Built for ${profile.targetAudience}.`,
        items: services,
      },
    });

    sections = upsertSection(sections, "booking", {
      enabled: true,
      content: {
        eyebrow: "Get Started",
        headline: isEmergency ? emergencyTitle : "Schedule Your Consultation",
        subheadline: isEmergency
          ? allow247
            ? `Reach us any time — we respond to ${profile.location} emergencies fast.`
            : `Contact us for urgent help — we respond to ${profile.location} emergencies during our business hours.`
          : "Pick a convenient time and we will handle the rest.",
        primaryCtaLabel: isEmergency ? emergencyCta : profile.primaryCta,
      },
    });

    sections = upsertSection(sections, "about", {
      enabled: true,
      content: aboutContent,
    });

    sections = upsertSection(sections, "faq", {
      enabled: isEmergency || base.variantIndex !== 1,
      content: buildFaqContent(profile, base.templateSlug, allow247),
    });

    sections = upsertSection(sections, "how-it-works", {
      enabled: isEmergency || base.variantIndex !== 2,
      content: buildProcessContent(profile, base.templateSlug, allowSameDay),
    });

    sections = upsertSection(sections, "trust", {
      enabled: true,
      content: {
        headline: `Trusted by clients across ${profile.location}`,
        subheadline: profile.valuePropositions[0],
      },
    });

    sections = upsertSection(sections, "reviews", {
      enabled: true,
      content: {
        headline: "What Our Customers Say",
        subheadline: "Hear from the customers we have served.",
      },
    });

    return {
      variantIndex: base.variantIndex,
      variantLabel: base.variantLabel,
      variantRationale: base.variantRationale,
      templateSlug: base.templateSlug,
      sections: normalizeOrder(
        applyTenantContextToSections(sections, tenantContext),
      ),
    };
  });
}

function parseJsonResponse(text: string): unknown {
  const cleaned = text.trim().replace(/```json\n?|\n?```/g, "");
  return JSON.parse(cleaned);
}

/**
 * AI output must never carry review data (fabricated reviews or ratings);
 * only owner-entered data from the editor is ever shown on a site.
 *
 * For `bento-emergency`, strip only unentered pack-default values
 * (`pack.defaultBrands`, default `responseMinutes: 45`, `dispatchFee: 89`),
 * while preserving tenant-entered values present in stored `sections_json`
 * (even when they happen to match a pack default) or differing from defaults.
 */
function sanitizeSections(
  value: unknown,
  trade: string,
  existingBento: ExistingBentoConfig | null,
): SectionConfig[] {
  return stripUnverifiedReviewData(
    sanitizeSectionsRaw(value, trade, existingBento),
  );
}

function sanitizeSectionsRaw(
  value: unknown,
  trade: string,
  existingBento: ExistingBentoConfig | null,
): SectionConfig[] {
  if (!Array.isArray(value)) return [];

  const packDefaultBrands = getContentPack(trade)?.defaultBrands ?? [];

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
    .map((row, index) => {
      const section = row.section as SectionId;
      const rawConfig =
        row.config && typeof row.config === "object"
          ? { ...(row.config as Record<string, unknown>) }
          : {};
      if (section === "bento-emergency") {
        // Carry forward / preserve tenant-entered values from stored sections_json;
        // otherwise strip only pack-default values while keeping distinct values.
        if (existingBento?.brands !== undefined) {
          rawConfig.brands = cloneStoredBrands(existingBento.brands);
        } else if (Object.prototype.hasOwnProperty.call(rawConfig, "brands")) {
          if (
            normalizeBrandList(rawConfig.brands).length === 0 ||
            isPackDefaultBrands(rawConfig.brands, packDefaultBrands)
          ) {
            delete rawConfig.brands;
          }
        }

        if (existingBento?.responseMinutes !== undefined) {
          rawConfig.responseMinutes = existingBento.responseMinutes;
        } else if (
          Object.prototype.hasOwnProperty.call(rawConfig, "responseMinutes")
        ) {
          if (
            parseOptionalNumber(rawConfig.responseMinutes, 1) === null ||
            isPackDefaultResponseMinutes(rawConfig.responseMinutes)
          ) {
            delete rawConfig.responseMinutes;
          }
        }

        if (existingBento?.dispatchFee !== undefined) {
          rawConfig.dispatchFee = existingBento.dispatchFee;
        } else if (
          Object.prototype.hasOwnProperty.call(rawConfig, "dispatchFee")
        ) {
          if (
            parseOptionalNumber(rawConfig.dispatchFee, 0) === null ||
            isPackDefaultDispatchFee(rawConfig.dispatchFee)
          ) {
            delete rawConfig.dispatchFee;
          }
        }

        if (existingBento?.operatingHours !== undefined) {
          rawConfig.operatingHours = existingBento.operatingHours;
        }
        if (existingBento?.serviceArea !== undefined) {
          rawConfig.serviceArea = existingBento.serviceArea;
        }
      }
      return {
        section,
        enabled: typeof row.enabled === "boolean" ? row.enabled : true,
        order: typeof row.order === "number" ? row.order : index + 1,
        config: rawConfig,
        content:
          row.content && typeof row.content === "object"
            ? (row.content as Record<string, unknown>)
            : undefined,
      };
    });
}

function sanitizeVariants(
  raw: unknown,
  profile: GenerationProfile,
  selectedTemplateSlug?: string | null,
  tenantContext?: TenantSectionContext,
  existingBento: ExistingBentoConfig | null = null,
): GeneratedSiteVariant[] {
  if (!Array.isArray(raw)) return [];

  const enforcedSlug = findTemplateBySlug(selectedTemplateSlug)?.slug ?? null;
  const out: GeneratedSiteVariant[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;

    const variantIndex =
      typeof row.variantIndex === "number" ? row.variantIndex : out.length + 1;
    const rawSlug =
      typeof row.templateSlug === "string" ? row.templateSlug.trim() : "";
    const templateSlug =
      enforcedSlug ?? findTemplateBySlug(rawSlug)?.slug ?? "modern";
    const sections = sanitizeSections(
      row.sections,
      profile.trade,
      existingBento,
    );
    if (sections.length === 0) continue;

    out.push({
      variantIndex,
      variantLabel:
        typeof row.variantLabel === "string" && row.variantLabel.trim()
          ? row.variantLabel.trim()
          : `Variant ${variantIndex}`,
      variantRationale:
        typeof row.variantRationale === "string" && row.variantRationale.trim()
          ? row.variantRationale.trim()
          : `Tailored for ${profile.businessName}.`,
      templateSlug,
      sections: normalizeOrder(
        applyTenantContextToSections(sections, tenantContext),
      ),
    });
  }

  return out.slice(0, 3);
}

async function generateWithGemini(
  profile: GenerationProfile,
  notes?: string,
  selectedTemplateSlug?: string | null,
  tenantContext?: TenantSectionContext,
  existingBento: ExistingBentoConfig | null = null,
): Promise<GeneratedSiteVariant[] | null> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const enforcedTemplate = findTemplateBySlug(selectedTemplateSlug);
  const templateConstraint = enforcedTemplate
    ? `All 3 variants MUST use templateSlug "${enforcedTemplate.slug}" (${enforcedTemplate.name}).`
    : "Allowed templateSlug values: modern, bold, trust-first.";

  const allow247 = tenantClaims247(tenantContext);
  const allowSameDay = tenantClaimsSameDay(tenantContext);

  const prompt = [
    "Generate exactly 3 website variants for a local business based on onboarding data.",
    "Return ONLY valid JSON as an array of 3 items.",
    "Each item must include: variantIndex, variantLabel, variantRationale, templateSlug, sections.",
    "Each sections item must include: section, enabled, order, config, content.",
    "Allowed section values: hero, answer-first-aeo, bento-emergency, services, trust, financing, booking, reviews, about, faq, how-it-works, gallery.",
    templateConstraint,
    "Use onboarding inputs as source of truth; do not invent factual claims or certifications.",
    "Never populate bento-emergency config.brands, config.responseMinutes, or config.dispatchFee unless explicitly provided by the business.",
    !allow247
      ? "Do NOT claim 24/7 availability, 24-hour service, day-and-night response, or any-time availability (even if the template is named '24/7 Response'). Use neutral emergency/urgent copy that respects the business's actual operating hours."
      : "",
    !allowSameDay
      ? "Do NOT claim same-day resolution or same-day availability unless explicitly stated by the business."
      : "",
    "Never invent customer reviews, testimonials, star ratings, or review counts. For the reviews section return only eyebrow, headline, and subheadline.",
    "Use the business USP, tagline, CTA, and about narrative as core source text.",
    "",
    "Variant strategy goals:",
    "1) Conversion-First: strong CTA, direct messaging, service-led structure.",
    "2) Brand Story: trust-first narrative, social proof emphasis, warmer voice.",
    "3) Authority Process: professional voice, process clarity, FAQ confidence.",
    "",
    `Business name: ${profile.businessName}`,
    `Trade: ${profile.trade}`,
    `Industry: ${profile.industry}`,
    `Location: ${profile.location}`,
    `Service area: ${profile.serviceArea}`,
    profile.operatingHours ? `Operating hours: ${profile.operatingHours}` : "",
    `Target audience: ${profile.targetAudience}`,
    `USP: ${profile.usp}`,
    `Tagline: ${profile.tagline || "none provided"}`,
    `Primary CTA: ${profile.primaryCta}`,
    `About narrative: ${profile.aboutNarrative}`,
    `Value propositions: ${profile.valuePropositions.join(" | ") || "none provided"}`,
    `Key phrases: ${profile.keyPhrases.join(" | ") || "none provided"}`,
    `Tone preference: ${profile.tone}`,
    `Services offered: ${profile.services.join(" | ") || "none provided"}`,
    notes ? `Admin notes: ${notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const response = await fetch(
      `${GEMINI_API_BASE}/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 4096,
            responseMimeType: "application/json",
          },
        }),
      },
    );

    if (!response.ok) return null;

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== "string" || !text.trim()) return null;

    const parsed = parseJsonResponse(text);
    const sanitized = sanitizeVariants(
      parsed,
      profile,
      selectedTemplateSlug,
      tenantContext,
      existingBento,
    );
    return sanitized.length === 3 ? sanitized : null;
  } catch {
    return null;
  }
}

export async function generateSiteVariants(
  tenant: WaasTenant,
  notes?: string,
  selectedTemplateSlug?: string | null,
  existing?: ExistingVariantInput,
): Promise<GeneratedSiteVariant[]> {
  const profile = buildProfile(tenant);
  const tenantContext = extractTenantSectionContext(tenant);
  const existingBento = extractExistingBentoConfig(tenant, existing);
  const resolvedSlug =
    findTemplateBySlug(selectedTemplateSlug)?.slug ??
    extractSelectedTemplateSlugFromBrandConfig(tenant.brand_config);
  const aiVariants = await generateWithGemini(
    profile,
    notes,
    resolvedSlug,
    tenantContext,
    existingBento,
  );
  if (aiVariants && aiVariants.length === 3) {
    return aiVariants;
  }

  return buildDeterministicVariants(
    profile,
    resolvedSlug,
    tenantContext,
    existingBento ? { existingBentoConfig: existingBento } : existing,
  );
}
