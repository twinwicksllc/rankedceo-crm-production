import { getContentPack } from "@/lib/waas/content-packs";
import { extractTenantSectionContext } from "@/lib/waas/templates/registry";
import type { WaasTenant } from "@/lib/waas/types";
import type { GenerationProfile } from "./types";
import { asRecord, extractList } from "./_shared";

// ---------------------------------------------------------------------------
// Build generation profile from WaasTenant
// ---------------------------------------------------------------------------

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

/**
 * Resolve tenant-supplied services across all persisted brand_config / tenant
 * keys (string or array). Returns an empty array only when the tenant truly
 * provided no services, so callers can safely fall back to content-pack
 * defaults only in that case.
 */
export function extractTenantServices(tenant: WaasTenant): string[] {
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

  // ── Industry content pack ────────────────────────────────────────────────
  // Provides trade-specific fallbacks for services, keywords, and trust
  // signals when the tenant's own intake profile is sparse.
  const pack = getContentPack(trade);

  // Services: tenant-supplied services always win; pack defaults fill the gap
  // ONLY when the tenant truly provided no services.
  const intakeServices = extractTenantServices(tenant);
  const services =
    intakeServices.length > 0
      ? intakeServices
      : pack.defaultServices.slice(0, 6).map((s) => s.title);

  // SEO key phrases: merge tenant phrases & target keywords with pack terms (deduplicated)
  const intakeKeyPhrases = extractList([
    ...extractList(seo.key_phrases),
    ...extractList(seo.target_keywords),
  ]);
  const packKeyPhrases = [
    ...pack.seoKeywords.headTerms,
    ...pack.seoKeywords.midTail.slice(0, 3),
  ];
  const seenLower = new Set(intakeKeyPhrases.map((kw) => kw.toLowerCase()));
  const keyPhrases =
    intakeKeyPhrases.length > 0
      ? [
          ...intakeKeyPhrases,
          ...packKeyPhrases.filter((kw) => !seenLower.has(kw.toLowerCase())),
        ].slice(0, 12)
      : packKeyPhrases.slice(0, 8);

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
    primaryCta: nonEmptyString(content.primary_cta) ?? "Book a Free Estimate",
    aboutNarrative:
      nonEmptyString(content.about_narrative) ??
      `${businessName} serves clients in ${location} with reliable ${trade.toLowerCase()} services.`,
    valuePropositions: extractList(content.value_propositions),
    keyPhrases,
    targetAudience,
    tone: nonEmptyString(brand.tone) ?? "Professional",
    serviceArea: tenantContext.serviceArea ?? location,
    services,
    tradeDisplayName: pack.displayName,
    trustSignals: pack.trustSignals,
  };
}
