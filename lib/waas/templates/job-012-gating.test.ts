import test from "node:test";
import assert from "node:assert/strict";

import {
  TEMPLATE_REGISTRY,
  applyTenantContextToSections,
  extractStoredBentoOperatingHours,
  extractTenantSectionContext,
  getTemplate,
  isRoundTheClockHoursOrClaim,
  isSameDayClaim,
  neutralizeUngated247Text,
  neutralizeUngatedSameDayStepTitle,
  neutralizeUngatedSameDayText,
  resolveSections,
  resolveTenantClaimAuthority,
  tenantClaims247,
  tenantClaimsSameDay,
} from "@/lib/waas/templates/registry";
import {
  buildDeterministicVariants,
  buildProfile,
  extractExistingBentoConfig,
  gateVariantMetadataText,
  generateSiteVariants,
  sanitizeVariants,
} from "@/lib/waas/services/generate-site-content";
import { buildInitialSiteTier2Context } from "@/lib/waas/services/generate-initial-site";
import { buildProfile as buildInitialSiteProfile } from "@/lib/waas/services/generate-initial-site/profile";
import {
  buildTier1Variant,
  persistTier1Variant,
} from "@/lib/waas/services/generate-initial-site/tier1";
import {
  runGeminiEnhancement,
  sanitizeTier2Sections,
} from "@/lib/waas/services/generate-initial-site/tier2";
import type { SiteTemplateDbClient } from "@/lib/waas/templates/site-template-db";
import { buildExistingVariantInput } from "@/lib/waas/actions/admin/_generate-variants";
import {
  buildEditableFields,
  getBentoConfigDefaults,
  getSuggestedBentoBrands,
} from "@/lib/waas/client-edit/editable-fields";
import type { BrandConfigLike } from "@/lib/waas/client-edit/editable-fields";
import { getContentPack } from "@/lib/waas/content-packs";
import { TRADE_SERVICES } from "@/lib/waas/trade-services";
import {
  resolveBentoBrands,
  resolveBentoOperatingHours,
  resolveBentoServiceArea,
} from "@/components/waas/sections/BentoEmergencySection";
import { resolveServiceGridItems } from "@/components/waas/sections/ServiceGrid";
import type {
  AnswerFirstAEOSectionContent,
  BookingSectionContent,
  FAQSectionContent,
  HeroSectionContent,
  HowItWorksSectionContent,
  ResolvedTenant,
  SectionConfig,
} from "@/lib/waas/templates/types";
import type { WaasTenant } from "@/lib/waas/types";

function makeFinalCheckPlumber(overrides: {
  operatingHours?: string | null;
  usp?: string;
  primaryCta?: string | null;
} = {}): WaasTenant {
  const hours =
    overrides.operatingHours === undefined
      ? "Mon-Fri 8AM-5PM, Sat 9AM-1PM"
      : overrides.operatingHours;
  const usp =
    overrides.usp ?? "Dependable local plumbing for Gurnee homeowners";

  return {
    id: "tenant-final-check",
    slug: "final-check-plumbing-llc",
    subdomain: "final-check-plumbing-llc",
    domain: null,
    legal_name: "Final Check Plumbing LLC",
    primary_trade: "Plumbing",
    target_industry: "Plumbing",
    target_location: "Gurnee, IL",
    city: "Gurnee",
    state: "IL",
    usp,
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
      ...(hours ? { operating_hours: hours, business_hours: hours } : {}),
      service_area: "Gurnee and surrounding Lake County",
      intake_profile: {
        services_offered:
          "Drain Cleaning, Water Heater Repair, Leak Detection, Pipe Replacement",
      },
      content: {
        usp,
        ...(overrides.primaryCta ? { primary_cta: overrides.primaryCta } : {}),
      },
      contact: {
        city: "Gurnee",
        state: "IL",
        phone: "847-555-0199",
      },
    },
  } as unknown as WaasTenant;
}

function collectAllStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(collectAllStrings);
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).flatMap(
      collectAllStrings,
    );
  }
  return [];
}

function heroContent(
  section: SectionConfig | undefined,
): HeroSectionContent | undefined {
  return section?.content as HeroSectionContent | undefined;
}

function bookingContent(
  section: SectionConfig | undefined,
): BookingSectionContent | undefined {
  return section?.content as BookingSectionContent | undefined;
}

function faqContent(
  section: SectionConfig | undefined,
): FAQSectionContent | undefined {
  return section?.content as FAQSectionContent | undefined;
}

function howItWorksContent(
  section: SectionConfig | undefined,
): HowItWorksSectionContent | undefined {
  return section?.content as HowItWorksSectionContent | undefined;
}

function aeoContent(
  section: SectionConfig | undefined,
): AnswerFirstAEOSectionContent | undefined {
  return section?.content as AnswerFirstAEOSectionContent | undefined;
}

// ---------------------------------------------------------------------------
// (a) Tenant with NO entered brands leaves stored, editable, and rendered
//     brands empty — while pack defaultBrands stays available as suggestions.
// ---------------------------------------------------------------------------

test("JOB-012 (a): deterministic generation + editable fields + render leave brands empty when none entered", async () => {
  const prevApiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const tenant = makeFinalCheckPlumber();
    const variants = await generateSiteVariants(tenant, undefined, "emergency");
    assert.equal(variants.length, 3);

    for (const variant of variants) {
      const bento = variant.sections.find(
        (s) => s.section === "bento-emergency",
      );
      assert.ok(bento, "bento-emergency section should exist");
      assert.equal(
        bento.config?.brands,
        undefined,
        "generated section config.brands must not be seeded with pack defaults",
      );
      assert.equal(bento.config?.responseMinutes, undefined);
      assert.equal(bento.config?.dispatchFee, undefined);
      assert.equal(
        bento.config?.operatingHours,
        "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      );
      assert.equal(
        bento.config?.serviceArea,
        "Gurnee and surrounding Lake County",
      );

      // Editor field must be empty even when primaryTrade is Plumbing
      const fields = buildEditableFields({
        sections: variant.sections,
        brandConfig: tenant.brand_config as unknown as BrandConfigLike,
        primaryTrade: "Plumbing",
        operatingHours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
        serviceArea: "Gurnee and surrounding Lake County",
        targetLocation: "Gurnee, IL",
      });
      const brandsField = fields.find((f) => f.path.endsWith(".config.brands"));
      assert.ok(brandsField, "brands field should be surfaced in editor");
      assert.equal(
        brandsField?.value,
        "",
        "editor Brands Serviced must stay empty when tenant never entered brands",
      );

      // Renderer helper must also return [] (never substitute pack defaultBrands)
      const packBrands = getContentPack("Plumbing").defaultBrands ?? [];
      assert.deepEqual(packBrands, [
        "Kohler",
        "Moen",
        "Delta",
        "Bradford White",
      ]);
      assert.deepEqual(
        resolveBentoBrands(bento.config, packBrands),
        [],
        "render resolver must not substitute pack defaultBrands",
      );
    }

    // Explicit suggestion source (JOB-007) remains intact
    assert.deepEqual(getSuggestedBentoBrands("Plumbing"), [
      "Kohler",
      "Moen",
      "Delta",
      "Bradford White",
    ]);
    assert.equal(
      getBentoConfigDefaults({ primaryTrade: "Plumbing" }).brands,
      "",
    );
  } finally {
    if (prevApiKey !== undefined) process.env.GEMINI_API_KEY = prevApiKey;
  }
});

// ---------------------------------------------------------------------------
// (b) Tenant WITH entered brands keeps them across resolution, editor, render
// ---------------------------------------------------------------------------

test("JOB-012 (b): tenant with entered brands keeps them in resolveSections, editor, and render", () => {
  const tenant = makeFinalCheckPlumber();
  const context = extractTenantSectionContext(tenant);
  const template = getTemplate("emergency");

  const overrideWithArray: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 3,
      config: { brands: ["Kohler", "Moen"] },
    } as SectionConfig,
  ];
  const resolvedArray = resolveSections(
    template.default_layout_json,
    overrideWithArray,
    context,
  );
  const bentoArray = resolvedArray.find((s) => s.section === "bento-emergency");
  assert.ok(bentoArray, "bento-emergency section should exist");
  assert.deepEqual(bentoArray.config?.brands, ["Kohler", "Moen"]);
  assert.deepEqual(resolveBentoBrands(bentoArray.config), ["Kohler", "Moen"]);

  const fieldsArray = buildEditableFields({
    sections: resolvedArray,
    brandConfig: tenant.brand_config as unknown as BrandConfigLike,
    primaryTrade: "Plumbing",
  });
  assert.equal(
    fieldsArray.find((f) => f.path.endsWith(".config.brands"))?.value,
    "Kohler, Moen",
  );

  const overrideWithCsv: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 3,
      config: { brands: "Rheem, Navien, Toto" },
    } as SectionConfig,
  ];
  const resolvedCsv = resolveSections(
    template.default_layout_json,
    overrideWithCsv,
    context,
  );
  const bentoCsv = resolvedCsv.find((s) => s.section === "bento-emergency");
  assert.ok(bentoCsv, "bento-emergency section should exist");
  assert.deepEqual(resolveBentoBrands(bentoCsv.config), [
    "Rheem",
    "Navien",
    "Toto",
  ]);
  const fieldsCsv = buildEditableFields({
    sections: resolvedCsv,
    brandConfig: tenant.brand_config as unknown as BrandConfigLike,
    primaryTrade: "Plumbing",
  });
  assert.equal(
    fieldsCsv.find((f) => f.path.endsWith(".config.brands"))?.value,
    "Rheem, Navien, Toto",
  );
});

// ---------------------------------------------------------------------------
// (c) 24/7 assertions absent when hours are business-hours-only,
//     present when hours contain 24/7 or 24 hours
// ---------------------------------------------------------------------------

test("JOB-012 (c): 24/7 claim predicate accurately distinguishes business hours vs round-the-clock", () => {
  assert.equal(isRoundTheClockHoursOrClaim("Mon-Fri 8AM-5PM, Sat 9AM-1PM"), false);
  assert.equal(isRoundTheClockHoursOrClaim("Mon-Sat 7AM-6PM"), false);
  assert.equal(isRoundTheClockHoursOrClaim(""), false);
  assert.equal(isRoundTheClockHoursOrClaim(null), false);

  assert.equal(isRoundTheClockHoursOrClaim("24/7"), true);
  assert.equal(isRoundTheClockHoursOrClaim("24/7 Emergency Service"), true);
  assert.equal(isRoundTheClockHoursOrClaim("Open 24 hours"), true);
  assert.equal(isRoundTheClockHoursOrClaim("24-hour dispatch"), true);
  assert.equal(isRoundTheClockHoursOrClaim("Round-the-clock plumbing"), true);

  assert.equal(
    tenantClaims247(extractTenantSectionContext(makeFinalCheckPlumber())),
    false,
  );
  assert.equal(
    tenantClaims247(
      extractTenantSectionContext(
        makeFinalCheckPlumber({ operatingHours: "24/7" }),
      ),
    ),
    true,
  );
  assert.equal(
    tenantClaims247(
      extractTenantSectionContext(
        makeFinalCheckPlumber({ operatingHours: "Open 24 hours" }),
      ),
    ),
    true,
  );
});

test("JOB-012 (c): emergency template deterministic generation omits 24/7 copy for business-hours-only tenant", () => {
  // Template name itself stays "24/7 Response"
  assert.equal(TEMPLATE_REGISTRY.emergency.name, "24/7 Response");

  const tenant = makeFinalCheckPlumber();
  const profile = buildProfile(tenant);
  const context = extractTenantSectionContext(tenant);
  const variants = buildDeterministicVariants(profile, "emergency", context);

  for (const variant of variants) {
    const allText = collectAllStrings(
      variant.sections.map((s) => s.content),
    ).join("\n");

    assert.ok(
      !/24\/7|24 hours|day and night|any time/i.test(allText),
      `Variant ${variant.variantIndex} must not assert 24/7, day-and-night, or any-time availability; got:\n${allText}`,
    );

    const faq = variant.sections.find((s) => s.section === "faq");
    const faqItems = faqContent(faq)?.items ?? [];
    assert.equal(faqItems[0]?.question, "Do you handle emergencies?");
    assert.ok(!/24\/7|day and night/i.test(faqItems[0]?.answer ?? ""));

    const booking = variant.sections.find((s) => s.section === "booking");
    assert.equal(bookingContent(booking)?.primaryCtaLabel, "Book Now");
    assert.equal(booking?.config?.urgencyLabel, false);

    const trust = variant.sections.find((s) => s.section === "trust");
    assert.equal(trust?.config?.urgencyBadge, false);

    const hero = variant.sections.find((s) => s.section === "hero");
    assert.equal(heroContent(hero)?.eyebrow, "Plumbing — Gurnee, IL");
    assert.equal(heroContent(hero)?.primaryCtaLabel, "Book Now");
  }
});

test("JOB-012 (c): emergency template deterministic generation INCLUDES 24/7 copy when hours contain 24/7 or 24 hours", () => {
  for (const hours of ["24/7", "Open 24 hours daily"]) {
    const tenant = makeFinalCheckPlumber({ operatingHours: hours });
    const profile = buildProfile(tenant);
    const context = extractTenantSectionContext(tenant);
    const variants = buildDeterministicVariants(profile, "emergency", context);

    const first = variants[0];
    const hero = first.sections.find((s) => s.section === "hero");
    const booking = first.sections.find((s) => s.section === "booking");
    const trust = first.sections.find((s) => s.section === "trust");
    const faq = first.sections.find((s) => s.section === "faq");
    const faqItems = faqContent(faq)?.items ?? [];

    assert.equal(heroContent(hero)?.eyebrow, "24/7 Plumbing — Gurnee, IL");
    assert.equal(
      heroContent(hero)?.primaryCtaLabel,
      "Book Now — Available 24/7",
    );
    assert.equal(
      bookingContent(booking)?.primaryCtaLabel,
      "Book Now — Available 24/7",
    );
    assert.equal(booking?.config?.urgencyLabel, true);
    assert.equal(trust?.config?.urgencyBadge, true);
    assert.equal(faqItems[0]?.question, "Do you offer 24/7 emergency service?");
    assert.match(faqItems[0]?.answer ?? "", /day and night/i);
  }
});

test("JOB-012 (c): applyTenantContextToSections neutralizes all 5 verbatim ungated 24/7 strings for business-hours tenant and preserves them for 24/7 tenant", () => {
  const rawEmergencySections: SectionConfig[] = [
    {
      section: "hero",
      enabled: true,
      order: 1,
      config: { variant: "emergency" },
      content: {
        eyebrow: "24/7 Plumbing — Gurnee, IL",
        headline: "24/7 Plumbing — Gurnee, IL",
        subheadline:
          "Reach us any time — we respond to Gurnee, IL emergencies fast.",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    } as SectionConfig,
    {
      section: "trust",
      enabled: true,
      order: 2,
      config: { variant: "full-width", urgencyBadge: true },
      content: { headline: "24/7 Plumbing — Gurnee, IL" },
    } as SectionConfig,
    {
      section: "how-it-works",
      enabled: true,
      order: 3,
      config: { variant: "steps-numbered" },
      content: {
        steps: [
          { title: "Call Us", description: "Tell us what happened." },
          { title: "We Dispatch", description: "We route a local tech." },
          { title: "Same-Day Resolve", description: "Same-day repair service." },
        ],
      },
    } as SectionConfig,
    {
      section: "booking",
      enabled: true,
      order: 4,
      config: { variant: "modal-trigger", urgencyLabel: true },
      content: {
        headline: "24/7 Plumbing — Gurnee, IL",
        subheadline:
          "Reach us any time — we respond to Gurnee, IL emergencies fast.",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    } as SectionConfig,
    {
      section: "faq",
      enabled: true,
      order: 5,
      config: {},
      content: {
        items: [
          {
            question: "Do you offer 24/7 emergency service?",
            answer:
              "Yes — Final Check Plumbing LLC responds to emergency calls day and night.",
          },
        ],
      },
    } as SectionConfig,
  ];

  // Business-hours-only tenant -> all 5 slots neutralized
  const bizContext = extractTenantSectionContext(makeFinalCheckPlumber());
  const gatedBiz = applyTenantContextToSections(
    rawEmergencySections,
    bizContext,
  );
  const heroBiz = gatedBiz.find((s) => s.section === "hero")!;
  const trustBiz = gatedBiz.find((s) => s.section === "trust")!;
  const howBiz = gatedBiz.find((s) => s.section === "how-it-works")!;
  const bookingBiz = gatedBiz.find((s) => s.section === "booking")!;
  const faqBiz = gatedBiz.find((s) => s.section === "faq")!;

  assert.equal(heroContent(heroBiz)?.headline, "Plumbing — Gurnee, IL");
  assert.equal(heroContent(heroBiz)?.primaryCtaLabel, "Book Now");
  assert.ok(!/any time|24\/7/i.test(String(heroContent(heroBiz)?.subheadline)));
  assert.equal(trustBiz.config?.urgencyBadge, false);
  assert.equal(bookingBiz.config?.urgencyLabel, false);
  assert.equal(bookingContent(bookingBiz)?.primaryCtaLabel, "Book Now");
  assert.equal(
    faqContent(faqBiz)?.items?.[0]?.question,
    "Do you handle emergencies?",
  );
  assert.equal(
    faqContent(faqBiz)?.items?.[0]?.answer,
    "Call us and we'll help as quickly as we can during our business hours.",
  );
  assert.equal(
    howItWorksContent(howBiz)?.steps?.[2]?.title,
    "We Resolve It",
  );

  // 24/7 tenant -> 24/7 claims preserved (same-day still neutral unless claimed)
  const roundClockContext = extractTenantSectionContext(
    makeFinalCheckPlumber({ operatingHours: "24/7 Emergency Hours" }),
  );
  const gated247 = applyTenantContextToSections(
    rawEmergencySections,
    roundClockContext,
  );
  const hero247 = gated247.find((s) => s.section === "hero")!;
  const trust247 = gated247.find((s) => s.section === "trust")!;
  const how247 = gated247.find((s) => s.section === "how-it-works")!;
  const booking247 = gated247.find((s) => s.section === "booking")!;
  const faq247 = gated247.find((s) => s.section === "faq")!;

  assert.equal(heroContent(hero247)?.headline, "24/7 Plumbing — Gurnee, IL");
  assert.equal(
    heroContent(hero247)?.primaryCtaLabel,
    "Book Now — Available 24/7",
  );
  assert.equal(
    heroContent(hero247)?.subheadline,
    "Reach us any time — we respond to Gurnee, IL emergencies fast.",
  );
  assert.equal(trust247.config?.urgencyBadge, true);
  assert.equal(booking247.config?.urgencyLabel, true);
  assert.equal(
    faqContent(faq247)?.items?.[0]?.question,
    "Do you offer 24/7 emergency service?",
  );
  assert.equal(
    howItWorksContent(how247)?.steps?.[2]?.title,
    "We Resolve It",
    "24/7 hours alone must not unlock same-day resolution claims",
  );
});

// ---------------------------------------------------------------------------
// (d) Same-day label neutral by default; enabled only on explicit same-day claim
// ---------------------------------------------------------------------------

test("JOB-012 (d): same-day process step label is neutral by default and preserved only when claimed", () => {
  assert.equal(isSameDayClaim("Mon-Fri 8AM-5PM"), false);
  assert.equal(isSameDayClaim("Same-day plumbing repair"), true);
  assert.equal(neutralizeUngatedSameDayStepTitle("Same-Day Resolve"), "We Resolve It");
  assert.equal(neutralizeUngated247Text("Book Now — Available 24/7", "cta"), "Book Now");
  assert.equal(neutralizeUngated247Text("24/7 Plumbing — Gurnee, IL", "heading"), "Plumbing — Gurnee, IL");

  // Default (no same-day claim)
  const defaultTenant = makeFinalCheckPlumber();
  const defaultContext = extractTenantSectionContext(defaultTenant);
  assert.equal(tenantClaimsSameDay(defaultContext), false);
  const defaultVariants = buildDeterministicVariants(
    buildProfile(defaultTenant),
    "emergency",
    defaultContext,
  );
  const defaultSteps = howItWorksContent(
    defaultVariants[0].sections.find((s) => s.section === "how-it-works"),
  )?.steps;
  assert.ok(defaultSteps, "how-it-works steps should exist");
  assert.equal(defaultSteps[2]?.title, "We Resolve It");
  assert.ok(!/same[- ]day/i.test(JSON.stringify(defaultSteps)));

  // Explicit tenant same-day claim
  const sameDayTenant = makeFinalCheckPlumber({
    usp: "Same-day plumbing repairs across Lake County",
  });
  const sameDayContext = extractTenantSectionContext(sameDayTenant);
  assert.equal(tenantClaimsSameDay(sameDayContext), true);
  const sameDayVariants = buildDeterministicVariants(
    buildProfile(sameDayTenant),
    "emergency",
    sameDayContext,
  );
  const sameDaySteps = howItWorksContent(
    sameDayVariants[0].sections.find((s) => s.section === "how-it-works"),
  )?.steps;
  assert.ok(sameDaySteps, "how-it-works steps should exist");
  assert.equal(sameDaySteps[2]?.title, "Same-Day Resolve");
});

test("JOB-012: GENERIC_FALLBACK content pack contains no ungated 24/7 or Same-Day claims", () => {
  const generic = getContentPack("unlisted-custom-trade-xyz");
  assert.equal(generic.trade, "general");
  const emergencyHero = generic.heroCopyPatterns.emergency;
  assert.ok(
    emergencyHero,
    "generic fallback pack should define emergency hero copy",
  );
  assert.ok(!/24\/7/i.test(emergencyHero.eyebrow));
  assert.ok(!/24\/7/i.test(emergencyHero.subheadline));
  for (const svc of generic.defaultServices) {
    assert.ok(
      !/same[- ]day/i.test(svc.title),
      `generic service "${svc.title}" should not claim same-day availability`,
    );
  }
});

test("JOB-012: blank hours and legacy 24/7 bento placeholders never unlock 24/7 claims", () => {
  const blankHoursTenant = makeFinalCheckPlumber({ operatingHours: null });
  const context = extractTenantSectionContext(blankHoursTenant);
  assert.equal(tenantClaims247(context), false);

  const sectionsWithLegacyHours: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { operatingHours: "24/7 Priority Support" },
    } as SectionConfig,
    {
      section: "booking",
      enabled: true,
      order: 2,
      config: { variant: "modal-trigger", urgencyLabel: true },
      content: { primaryCtaLabel: "Book Now — Available 24/7" },
    } as SectionConfig,
    {
      section: "how-it-works",
      enabled: true,
      order: 3,
      config: {},
      content: { steps: [{ title: "Same-Day Resolve", description: "Fast." }] },
    } as SectionConfig,
  ];

  const gated = applyTenantContextToSections(sectionsWithLegacyHours, context);
  const booking = gated.find((s) => s.section === "booking")!;
  const how = gated.find((s) => s.section === "how-it-works")!;
  assert.equal(booking.config?.urgencyLabel, false);
  assert.equal(bookingContent(booking)?.primaryCtaLabel, "Book Now");
  assert.equal(
    howItWorksContent(how)?.steps?.[0]?.title,
    "We Resolve It",
  );
});

test("JOB-012: Gemini AI generation strips unentered bento brands/metrics and gates ungated 24/7 + same-day copy", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-key";

  const makeAiVariant = (idx: number) => ({
    variantIndex: idx,
    variantLabel: `Variant ${idx}`,
    variantRationale: "AI test",
    templateSlug: "emergency",
    sections: [
      {
        section: "hero",
        enabled: true,
        order: 1,
        config: { variant: "emergency" },
        content: {
          headline: "24/7 Plumbing — Gurnee, IL",
          subheadline:
            "Reach us any time — we respond to Gurnee, IL emergencies fast.",
          primaryCtaLabel: "Book Now — Available 24/7",
        },
      },
      {
        section: "bento-emergency",
        enabled: true,
        order: 2,
        config: {
          brands: ["Kohler", "Moen", "Delta", "Bradford White"],
          responseMinutes: 45,
          dispatchFee: 89,
        },
      },
      {
        section: "how-it-works",
        enabled: true,
        order: 3,
        config: {},
        content: {
          steps: [{ title: "Same-Day Resolve", description: "Done fast." }],
        },
      },
      {
        section: "faq",
        enabled: true,
        order: 4,
        config: {},
        content: {
          items: [
            {
              question: "Do you offer 24/7 emergency service?",
              answer:
                "Yes — Final Check Plumbing LLC responds to emergency calls day and night.",
            },
          ],
        },
      },
    ],
  });

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify([
                    makeAiVariant(1),
                    makeAiVariant(2),
                    makeAiVariant(3),
                  ]),
                },
              ],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  try {
    const tenant = makeFinalCheckPlumber();
    const variants = await generateSiteVariants(tenant, undefined, "emergency");
    assert.equal(variants.length, 3);

    for (const v of variants) {
      const bento = v.sections.find((s) => s.section === "bento-emergency")!;
      assert.equal(bento.config?.brands, undefined);
      assert.equal(bento.config?.responseMinutes, undefined);
      assert.equal(bento.config?.dispatchFee, undefined);

      const hero = v.sections.find((s) => s.section === "hero")!;
      assert.equal(heroContent(hero)?.headline, "Plumbing — Gurnee, IL");
      assert.equal(heroContent(hero)?.primaryCtaLabel, "Book Now");
      assert.ok(
        !/any time|24\/7/i.test(String(heroContent(hero)?.subheadline)),
      );

      const how = v.sections.find((s) => s.section === "how-it-works")!;
      assert.equal(
        howItWorksContent(how)?.steps?.[0]?.title,
        "We Resolve It",
      );

      const faq = v.sections.find((s) => s.section === "faq")!;
      assert.equal(
        faqContent(faq)?.items?.[0]?.question,
        "Do you handle emergencies?",
      );
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("JOB-012: resolveBentoBrands handles empty, whitespace, array, and CSV inputs without pack fallback", () => {
  const packBrands = ["Kohler", "Moen", "Delta", "Bradford White"];
  assert.deepEqual(
    resolveBentoBrands(
      undefined as unknown as SectionConfig["config"],
      packBrands,
    ),
    [],
  );
  assert.deepEqual(resolveBentoBrands({}, packBrands), []);
  assert.deepEqual(resolveBentoBrands({ brands: "" }, packBrands), []);
  assert.deepEqual(resolveBentoBrands({ brands: " ,  , " }, packBrands), []);
  assert.deepEqual(resolveBentoBrands({ brands: [] }, packBrands), []);
  assert.deepEqual(resolveBentoBrands({ brands: null }, packBrands), []);
  assert.deepEqual(resolveBentoBrands({ brands: ["Kohler", " Moen "] }, packBrands), [
    "Kohler",
    "Moen",
  ]);
  assert.deepEqual(resolveBentoBrands({ brands: "Kohler, Moen" }, packBrands), [
    "Kohler",
    "Moen",
  ]);
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fixes (5079402884, 5079402955, 5079499904, 5079499965)
// ---------------------------------------------------------------------------

test("PR #381 (5079402884): deterministic rebuild carries forward stored bento-emergency config", async () => {
  const prevApiKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const tenant = makeFinalCheckPlumber();
    const existingSections: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 3,
        config: {
          brands: ["Rheem", "Navien"],
          responseMinutes: 30,
          dispatchFee: 65,
          operatingHours: "Mon-Sat 7AM-6PM",
          serviceArea: "Lake County & Kenosha",
        },
      },
    ];

    const variants = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
      existingSections,
    );
    assert.equal(variants.length, 3);

    for (const variant of variants) {
      const bento = variant.sections.find(
        (s) => s.section === "bento-emergency",
      );
      assert.ok(bento, "bento-emergency section should exist");
      assert.deepEqual(bento.config.brands, ["Rheem", "Navien"]);
      assert.equal(bento.config.responseMinutes, 30);
      assert.equal(bento.config.dispatchFee, 65);
      // Authoritative tenant-entered operatingHours and serviceArea win over
      // older stored section values (PR #381 R3 / 5079842383).
      assert.equal(
        bento.config.operatingHours,
        "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      );
      assert.equal(
        bento.config.serviceArea,
        "Gurnee and surrounding Lake County",
      );
    }

    // When the tenant has NO authoritative entered operatingHours or
    // serviceArea, stored section operatingHours and serviceArea carry forward
    // untouched across deterministic rebuilds.
    const blankHoursAndAreaTenant = makeFinalCheckPlumber({
      operatingHours: null,
    });
    delete (
      blankHoursAndAreaTenant.brand_config as unknown as Record<string, unknown>
    ).service_area;
    const carriedBlankVariants = await generateSiteVariants(
      blankHoursAndAreaTenant,
      undefined,
      "emergency",
      existingSections,
    );
    for (const variant of carriedBlankVariants) {
      const bento = variant.sections.find(
        (s) => s.section === "bento-emergency",
      );
      assert.ok(bento, "bento-emergency section should exist");
      assert.deepEqual(bento.config.brands, ["Rheem", "Navien"]);
      assert.equal(bento.config.responseMinutes, 30);
      assert.equal(bento.config.dispatchFee, 65);
      assert.equal(bento.config.operatingHours, "Mon-Sat 7AM-6PM");
      assert.equal(bento.config.serviceArea, "Lake County & Kenosha");
    }

    // Cloned brand arrays must not share references across variants
    const v0Brands = variants[0].sections.find(
      (s) => s.section === "bento-emergency",
    )?.config.brands;
    const v1Brands = variants[1].sections.find(
      (s) => s.section === "bento-emergency",
    )?.config.brands;
    assert.notEqual(v0Brands, v1Brands);

    // 3-arg generateSiteVariants call when active_sections_json is attached on
    // tenant also carries forward stored bento config without a 4th argument.
    const tenantWithAttachedSections = {
      ...tenant,
      active_sections_json: existingSections,
    } as unknown as WaasTenant;
    const attachedVariants = await generateSiteVariants(
      tenantWithAttachedSections,
      undefined,
      "emergency",
    );
    const attachedBento = attachedVariants[0].sections.find(
      (s) => s.section === "bento-emergency",
    );
    assert.deepEqual(attachedBento?.config.brands, ["Rheem", "Navien"]);
    assert.equal(attachedBento?.config.responseMinutes, 30);
    assert.equal(attachedBento?.config.dispatchFee, 65);

    // Direct buildDeterministicVariants call with legacy placeholder hours/area
    // ignores legacy placeholders and falls back to tenantContext values.
    const legacyExisting: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 3,
        config: {
          brands: ["Toto"],
          dispatchFee: 0,
          operatingHours: "24/7 Priority Support",
          serviceArea: "Serving your local area",
        },
      },
    ];
    const directVariants = buildDeterministicVariants(
      buildProfile(tenant),
      "emergency",
      extractTenantSectionContext(tenant),
      legacyExisting,
    );
    const directBento = directVariants[0].sections.find(
      (s) => s.section === "bento-emergency",
    );
    assert.ok(directBento);
    assert.deepEqual(directBento.config.brands, ["Toto"]);
    assert.equal(directBento.config.dispatchFee, 0);
    assert.equal(
      directBento.config.operatingHours,
      "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
    );
    assert.equal(
      directBento.config.serviceArea,
      "Gurnee and surrounding Lake County",
    );
  } finally {
    if (prevApiKey !== undefined) process.env.GEMINI_API_KEY = prevApiKey;
  }
});

test("PR #381 (5079402955): claims247 gate precedence — entered/top-level hours win over nested/legacy copies", () => {
  // 1. Top-level entered hours beat brand_config, contact, and intake_profile
  const topLevelWins = extractTenantSectionContext({
    operating_hours: "Mon-Fri 8AM-5PM",
    usp: "24/7 emergency plumber",
    brand_config: {
      operating_hours: "24/7",
      contact: { hours: "24/7 Emergency" },
      intake_profile: { operating_hours: "Open 24 hours" },
      seo: { target_keywords: ["24/7 plumber"] },
    },
  });
  assert.equal(topLevelWins.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(topLevelWins.claims247, false);
  assert.equal(tenantClaims247(topLevelWins), false);

  // 2. brand_config entered hours beat nested contact and intake_profile copies
  const brandWins = extractTenantSectionContext({
    brand_config: {
      operating_hours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      contact: { operating_hours: "24/7" },
      intake_profile: { hours: "Open 24 hours" },
      content: { primary_cta: "Book Now — Available 24/7" },
    },
  });
  assert.equal(brandWins.operatingHours, "Mon-Fri 8AM-5PM, Sat 9AM-1PM");
  assert.equal(brandWins.claims247, false);
  assert.equal(tenantClaims247(brandWins), false);

  // 3. Top-level 24/7 hours win over nested business-hours copy
  const topLevel247Wins = extractTenantSectionContext({
    operating_hours: "24/7 Emergency Service",
    brand_config: {
      operating_hours: "Mon-Fri 8AM-5PM",
      contact: { hours: "Mon-Fri 9AM-5PM" },
    },
  });
  assert.equal(topLevel247Wins.operatingHours, "24/7 Emergency Service");
  assert.equal(topLevel247Wins.claims247, true);
  assert.equal(tenantClaims247(topLevel247Wins), true);

  // 4. applyTenantContextToSections: top-level business hours beat stale
  //    non-legacy 24/7 hours stored inside bento-emergency.config
  const sectionsWithStaleBento247: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { operatingHours: "Open 24 hours" },
    },
    {
      section: "hero",
      enabled: true,
      order: 2,
      config: { variant: "emergency" },
      content: {
        headline: "24/7 Plumbing — Gurnee, IL",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "trust",
      enabled: true,
      order: 3,
      config: { variant: "full-width", urgencyBadge: true },
    },
    {
      section: "booking",
      enabled: true,
      order: 4,
      config: { variant: "modal-trigger", urgencyLabel: true },
      content: { primaryCtaLabel: "Book Now — Available 24/7" },
    },
  ];

  const bizCtx = extractTenantSectionContext(makeFinalCheckPlumber());
  const gatedBiz = applyTenantContextToSections(
    sectionsWithStaleBento247,
    bizCtx,
  );
  const heroBiz = gatedBiz.find((s) => s.section === "hero");
  const trustBiz = gatedBiz.find((s) => s.section === "trust");
  const bookingBiz = gatedBiz.find((s) => s.section === "booking");
  assert.equal(heroContent(heroBiz)?.headline, "Plumbing — Gurnee, IL");
  assert.equal(heroContent(heroBiz)?.primaryCtaLabel, "Book Now");
  assert.equal(trustBiz?.config.urgencyBadge, false);
  assert.equal(bookingBiz?.config.urgencyLabel, false);
  assert.equal(bookingContent(bookingBiz)?.primaryCtaLabel, "Book Now");

  // 5. When NO top-level entered hours exist, non-legacy bento hours decide
  const blankCtx = extractTenantSectionContext(
    makeFinalCheckPlumber({ operatingHours: null }),
  );
  const gatedFromBento247 = applyTenantContextToSections(
    sectionsWithStaleBento247,
    blankCtx,
  );
  assert.equal(
    heroContent(gatedFromBento247.find((s) => s.section === "hero"))?.headline,
    "24/7 Plumbing — Gurnee, IL",
  );
  assert.equal(
    gatedFromBento247.find((s) => s.section === "trust")?.config.urgencyBadge,
    true,
  );
});

test("PR #381 (5079499904): TRADE_SERVICES and ServiceGrid fallbacks are claim-free and respect tenant gating", () => {
  for (const [trade, items] of Object.entries(TRADE_SERVICES)) {
    assert.ok(items.length >= 6, `${trade} fallback should keep service items`);
    for (const item of items) {
      assert.ok(
        !/24\s*\/\s*7|24\s*hours?|same[- ]day/i.test(item.label),
        `TRADE_SERVICES[${trade}] item "${item.label}" must not contain ungated 24/7 or same-day claims`,
      );
    }
  }

  const bizTenant = makeFinalCheckPlumber() as unknown as ResolvedTenant;
  const fallbackItems = resolveServiceGridItems(bizTenant, undefined);
  assert.equal(fallbackItems.length, 6);
  for (const item of fallbackItems) {
    assert.ok(!/24\s*\/\s*7|same[- ]day/i.test(item.label));
  }

  // Even explicit ungated content.items passed directly to ServiceGrid respect tenant context
  const gatedExplicit = resolveServiceGridItems(bizTenant, {
    items: [
      {
        title: "24/7 Emergency Drain Clearing",
        description: "Same-day repair available day and night.",
      },
    ],
  });
  assert.equal(gatedExplicit[0]?.label, "Emergency Drain Clearing");
  assert.ok(!/24\s*\/\s*7|day and night|same[- ]day/i.test(gatedExplicit[0]?.description ?? ""));

  // 24/7 tenant keeps 24/7 service title
  const roundClockTenant = makeFinalCheckPlumber({
    operatingHours: "24/7",
  }) as unknown as ResolvedTenant;
  const preserved247 = resolveServiceGridItems(roundClockTenant, {
    items: [{ title: "24/7 Emergency Drain Clearing" }],
  });
  assert.equal(preserved247[0]?.label, "24/7 Emergency Drain Clearing");
});

test("PR #381 (5079499965): AI stripping scopes to pack defaults while preserving stored and non-default tenant bento values", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-key";

  const mockGeminiWithBentoConfig = (
    bentoConfig: Record<string, unknown>,
  ): void => {
    const makeVariant = (idx: number) => ({
      variantIndex: idx,
      variantLabel: `Variant ${idx}`,
      variantRationale: "AI test",
      templateSlug: "emergency",
      sections: [
        {
          section: "bento-emergency",
          enabled: true,
          order: 1,
          config: bentoConfig,
        },
      ],
    });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      makeVariant(1),
                      makeVariant(2),
                      makeVariant(3),
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;
  };

  try {
    const tenant = makeFinalCheckPlumber();

    // Case 1: Tenant actually entered values in stored sections_json that
    // happen to equal pack defaults -> PRESERVED (never stripped).
    const storedMatchingPackDefaults: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 1,
        config: {
          brands: ["Kohler", "Moen", "Delta", "Bradford White"],
          responseMinutes: 45,
          dispatchFee: 89,
        },
      },
    ];
    mockGeminiWithBentoConfig({
      brands: ["Kohler", "Moen", "Delta", "Bradford White"],
      responseMinutes: 45,
      dispatchFee: 89,
    });
    const preservedPackMatches = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
      storedMatchingPackDefaults,
    );
    for (const v of preservedPackMatches) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.deepEqual(bento?.config.brands, [
        "Kohler",
        "Moen",
        "Delta",
        "Bradford White",
      ]);
      assert.equal(bento?.config.responseMinutes, 45);
      assert.equal(bento?.config.dispatchFee, 89);
    }

    // Case 2: Tenant has stored custom values; AI attempts to emit pack
    // defaults -> tenant's stored custom values win & are preserved.
    const storedCustom: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 1,
        config: {
          brands: ["Rheem", "Navien"],
          responseMinutes: 30,
          dispatchFee: 65,
          operatingHours: "Mon-Sat 7AM-6PM",
          serviceArea: "Lake County",
        },
      },
    ];
    mockGeminiWithBentoConfig({
      brands: ["Kohler", "Moen", "Delta", "Bradford White"],
      responseMinutes: 45,
      dispatchFee: 89,
    });
    const preservedCustom = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
      storedCustom,
    );
    for (const v of preservedCustom) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.deepEqual(bento?.config.brands, ["Rheem", "Navien"]);
      assert.equal(bento?.config.responseMinutes, 30);
      assert.equal(bento?.config.dispatchFee, 65);
      // Authoritative tenant-entered operatingHours and serviceArea win over
      // older stored section values (PR #381 R3 / 5079842383).
      assert.equal(
        bento?.config.operatingHours,
        "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      );
      assert.equal(
        bento?.config.serviceArea,
        "Gurnee and surrounding Lake County",
      );
    }

    // When the tenant has no authoritative entered hours/serviceArea, stored
    // custom operatingHours and serviceArea also stay preserved over AI output.
    const noEnteredHoursAreaTenant = makeFinalCheckPlumber({
      operatingHours: null,
    });
    delete (
      noEnteredHoursAreaTenant.brand_config as unknown as Record<
        string,
        unknown
      >
    ).service_area;
    const preservedCustomNoEntered = await generateSiteVariants(
      noEnteredHoursAreaTenant,
      undefined,
      "emergency",
      storedCustom,
    );
    for (const v of preservedCustomNoEntered) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.deepEqual(bento?.config.brands, ["Rheem", "Navien"]);
      assert.equal(bento?.config.responseMinutes, 30);
      assert.equal(bento?.config.dispatchFee, 65);
      assert.equal(bento?.config.operatingHours, "Mon-Sat 7AM-6PM");
      assert.equal(bento?.config.serviceArea, "Lake County");
    }

    // Case 3: Tenant-entered values attached via brand_config.bento_config are
    // preserved, whereas AI-emitted values with no tenant-entered source are
    // dropped (PR #381 R2 / 5079748029).
    const tenantWithEnteredBento = {
      ...tenant,
      brand_config: {
        ...(tenant.brand_config as unknown as Record<string, unknown>),
        bento_config: {
          brands: ["Rheem", "Navien"],
          responseMinutes: 25,
          dispatchFee: 59,
        },
      },
    } as unknown as WaasTenant;
    mockGeminiWithBentoConfig({
      brands: ["Kohler", "Moen"],
      responseMinutes: 45,
      dispatchFee: 89,
    });
    const preservedFromTenantConfig = await generateSiteVariants(
      tenantWithEnteredBento,
      undefined,
      "emergency",
    );
    for (const v of preservedFromTenantConfig) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.deepEqual(bento?.config.brands, ["Rheem", "Navien"]);
      assert.equal(bento?.config.responseMinutes, 25);
      assert.equal(bento?.config.dispatchFee, 59);
    }

    // Case 4: No stored sections, AI emits pack-default values (even reordered CSV
    // / numeric strings) -> STRIPPED.
    mockGeminiWithBentoConfig({
      brands: "Moen, Kohler, Bradford White, Delta",
      responseMinutes: "45",
      dispatchFee: "89",
    });
    const strippedPackDefaults = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
    );
    for (const v of strippedPackDefaults) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.equal(bento?.config.brands, undefined);
      assert.equal(bento?.config.responseMinutes, undefined);
      assert.equal(bento?.config.dispatchFee, undefined);
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fix Round 2 (5079748029, 5079748068, 5079748093)
// ---------------------------------------------------------------------------

test("PR #381 R2 (5079748029): AI-invented responseMinutes, dispatchFee, and brands are always dropped when nothing is entered", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-key";

  const mockGeminiWithBentoConfig = (
    bentoConfig: Record<string, unknown>,
  ): void => {
    const makeVariant = (idx: number) => ({
      variantIndex: idx,
      variantLabel: `Variant ${idx}`,
      variantRationale: "AI test",
      templateSlug: "emergency",
      sections: [
        {
          section: "bento-emergency",
          enabled: true,
          order: 1,
          config: bentoConfig,
        },
      ],
    });
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      makeVariant(1),
                      makeVariant(2),
                      makeVariant(3),
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;
  };

  try {
    const tenant = makeFinalCheckPlumber();

    // 1. Tenant entered nothing for bento metrics/brands -> AI-invented
    //    non-pack-default values (responseMinutes: 30, dispatchFee: 65,
    //    brands: ["Rheem", "Navien"]) MUST ALL be dropped.
    mockGeminiWithBentoConfig({
      brands: ["Rheem", "Navien"],
      responseMinutes: 30,
      dispatchFee: 65,
      operatingHours: "Open 24 hours",
      serviceArea: "Anywhere 24/7",
    });
    const droppedAll = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
    );
    assert.equal(droppedAll.length, 3);
    for (const v of droppedAll) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.ok(bento, "bento-emergency section should exist");
      assert.equal(bento.config.brands, undefined);
      assert.equal(bento.config.responseMinutes, undefined);
      assert.equal(bento.config.dispatchFee, undefined);
      // Operating hours and service area come from tenant-entered data, not AI
      assert.equal(
        bento.config.operatingHours,
        "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      );
      assert.equal(
        bento.config.serviceArea,
        "Gurnee and surrounding Lake County",
      );
    }

    // 2. Partial tenant entry: tenant entered ONLY dispatchFee: 65 -> keep 65,
    //    drop AI-invented responseMinutes: 30 and brands: ["Rheem"].
    const partialExisting: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 1,
        config: { dispatchFee: 65 },
      },
    ];
    const partialResult = await generateSiteVariants(
      tenant,
      undefined,
      "emergency",
      partialExisting,
    );
    for (const v of partialResult) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.ok(bento);
      assert.equal(bento.config.dispatchFee, 65);
      assert.equal(bento.config.responseMinutes, undefined);
      assert.equal(bento.config.brands, undefined);
    }
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("PR #381 R2 (5079748068): sanitizeVariants gates AI 24/7, day-and-night, and Same-Day Resolve copy for business-hours tenant and preserves it for 24/7 tenant", () => {
  const rawAiVariants = [
    {
      variantIndex: 1,
      variantLabel: "24/7 Emergency Plumbing — Conversion-First",
      variantRationale:
        "Highlights 24/7 availability day and night with Same-Day Resolve.",
      templateSlug: "emergency",
      sections: [
        {
          section: "hero",
          enabled: true,
          order: 1,
          config: { variant: "emergency" },
          content: {
            eyebrow: "24/7 Plumbing — Gurnee, IL",
            headline: "24/7 Emergency Plumber in Gurnee",
            subheadline:
              "Reach us any time — our crew answers day and night with Same-Day Resolve.",
            primaryCtaLabel: "Book Now — Available 24/7",
          },
        },
        {
          section: "bento-emergency",
          enabled: true,
          order: 2,
          config: {
            operatingHours: "Open 24 hours",
            responseMinutes: 30,
            dispatchFee: 65,
            brands: ["Rheem"],
          },
        },
        {
          section: "trust",
          enabled: true,
          order: 3,
          config: { variant: "full-width", urgencyBadge: true },
          content: {
            headline: "24/7 Trusted Plumbing",
            badges: [
              { label: "24/7 Dispatch", sub: "Available day and night" },
            ],
          },
        },
        {
          section: "how-it-works",
          enabled: true,
          order: 4,
          config: { variant: "steps-numbered" },
          content: {
            steps: [
              { title: "Call Us 24/7", description: "Reach us day and night." },
              {
                title: "Same-Day Resolve",
                description: "Same-day repair guaranteed.",
              },
            ],
          },
        },
        {
          section: "faq",
          enabled: true,
          order: 5,
          config: {},
          content: {
            items: [
              {
                question: "Do you offer 24/7 emergency service?",
                answer:
                  "Yes — Final Check Plumbing LLC responds day and night.",
              },
            ],
          },
        },
        {
          section: "answer-first-aeo",
          enabled: true,
          order: 6,
          config: {},
          content: {
            items: [
              {
                question: "How fast can you dispatch?",
                answer: "We dispatch day and night with Same-Day Resolve.",
                keyFacts: ["24/7 emergency dispatch", "Same-day arrival"],
              },
            ],
          },
        },
        {
          section: "booking",
          enabled: true,
          order: 7,
          config: { variant: "modal-trigger", urgencyLabel: true },
          content: {
            headline: "24/7 Plumbing — Gurnee, IL",
            primaryCtaLabel: "Book Now — Available 24/7",
          },
        },
      ],
    },
  ];

  // 1. Business-hours-only tenant -> ALL 24/7, day-and-night, any-time, and
  //    Same-Day claims neutralized (including variantLabel, variantRationale,
  //    sections, AEO keyFacts, urgency flags, and AI-invented bento hours).
  const bizTenant = makeFinalCheckPlumber();
  const bizVariants = sanitizeVariants(
    rawAiVariants,
    buildProfile(bizTenant),
    "emergency",
    extractTenantSectionContext(bizTenant),
    null,
  );
  assert.equal(bizVariants.length, 1);
  const bizV = bizVariants[0];
  assert.ok(!/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(bizV.variantLabel));
  assert.ok(
    !/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(bizV.variantRationale),
  );
  const bizText = collectAllStrings(bizV.sections.map((s) => s.content)).join(
    "\n",
  );
  assert.ok(
    !/24\s*\/\s*7|24\s*hours?|day\s+and\s+night|any\s*time|same[- ]day/i.test(
      bizText,
    ),
    `Business-hours AI variant leaked ungated claim copy:\n${bizText}`,
  );
  const bizBento = bizV.sections.find((s) => s.section === "bento-emergency");
  assert.equal(bizBento?.config.operatingHours, "Mon-Fri 8AM-5PM, Sat 9AM-1PM");
  assert.equal(bizBento?.config.responseMinutes, undefined);
  assert.equal(bizBento?.config.dispatchFee, undefined);
  assert.equal(bizBento?.config.brands, undefined);
  assert.equal(
    bizV.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
    false,
  );
  assert.equal(
    bizV.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
    false,
  );
  assert.equal(
    howItWorksContent(
      bizV.sections.find((s) => s.section === "how-it-works"),
    )?.steps?.[1]?.title,
    "We Resolve It",
  );
  assert.equal(
    faqContent(bizV.sections.find((s) => s.section === "faq"))?.items?.[0]
      ?.question,
    "Do you handle emergencies?",
  );
  const bizAeoFacts =
    aeoContent(bizV.sections.find((s) => s.section === "answer-first-aeo"))
      ?.items?.[0]?.keyFacts ?? [];
  assert.ok(
    !/24\s*\/\s*7|same[- ]day/i.test(bizAeoFacts.join(" ")),
    `AEO keyFacts leaked ungated claims: ${bizAeoFacts.join(" | ")}`,
  );

  // 2. Blank-hours tenant -> AI-invented config.operatingHours: "Open 24 hours"
  //    is stripped and MUST NOT self-unlock 24/7 claims.
  const blankTenant = makeFinalCheckPlumber({ operatingHours: null });
  const blankVariants = sanitizeVariants(
    rawAiVariants,
    buildProfile(blankTenant),
    "emergency",
    extractTenantSectionContext(blankTenant),
    null,
  );
  const blankText = collectAllStrings(
    blankVariants[0].sections.map((s) => s.content),
  ).join("\n");
  assert.ok(
    !/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(blankText),
    `Blank-hours AI variant self-unlocked 24/7 via AI-emitted bento hours:\n${blankText}`,
  );
  assert.equal(
    blankVariants[0].sections.find((s) => s.section === "bento-emergency")
      ?.config.operatingHours,
    undefined,
  );

  // 3. Genuine 24/7 tenant -> 24/7 and day-and-night copy IS preserved
  //    (while Same-Day Resolve remains neutralized unless tenant claimed same-day).
  const roundClockTenant = makeFinalCheckPlumber({ operatingHours: "24/7" });
  const roundClockVariants = sanitizeVariants(
    rawAiVariants,
    buildProfile(roundClockTenant),
    "emergency",
    extractTenantSectionContext(roundClockTenant),
    null,
  );
  const rcV = roundClockVariants[0];
  assert.match(rcV.variantLabel, /24\/7/);
  assert.match(rcV.variantRationale, /24\/7/);
  assert.match(rcV.variantRationale, /day and night/i);
  assert.equal(
    heroContent(rcV.sections.find((s) => s.section === "hero"))?.headline,
    "24/7 Emergency Plumber in Gurnee",
  );
  assert.equal(
    heroContent(rcV.sections.find((s) => s.section === "hero"))
      ?.primaryCtaLabel,
    "Book Now — Available 24/7",
  );
  assert.equal(
    faqContent(rcV.sections.find((s) => s.section === "faq"))?.items?.[0]
      ?.question,
    "Do you offer 24/7 emergency service?",
  );
  assert.match(
    faqContent(rcV.sections.find((s) => s.section === "faq"))?.items?.[0]
      ?.answer ?? "",
    /day and night/i,
  );
  assert.equal(
    rcV.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
    true,
  );
  assert.equal(
    rcV.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
    true,
  );
  assert.equal(
    howItWorksContent(
      rcV.sections.find((s) => s.section === "how-it-works"),
    )?.steps?.[1]?.title,
    "We Resolve It",
    "24/7 hours alone must still neutralize Same-Day Resolve",
  );
});

test("PR #381 R2 (5079748093): SEO keyword '24/7 plumber' alone does NOT unlock 24/7 copy", () => {
  // 1. Tenant with NO entered operating hours and SEO keywords containing
  //    "24/7 plumber" / "same-day repair" -> MUST NOT unlock 24/7 or same-day.
  const keywordOnlyTenant = makeFinalCheckPlumber({ operatingHours: null });
  const keywordOnlyWithSeo = {
    ...keywordOnlyTenant,
    brand_config: {
      ...(keywordOnlyTenant.brand_config as unknown as Record<string, unknown>),
      seo: {
        target_keywords: ["24/7 plumber", "same-day drain cleaning"],
        key_phrases: ["24/7 emergency plumber", "same-day repair"],
      },
    },
  } as unknown as WaasTenant;

  const kwCtx = extractTenantSectionContext(keywordOnlyWithSeo);
  assert.equal(kwCtx.claims247, false);
  assert.equal(kwCtx.claimsSameDay, false);
  assert.equal(tenantClaims247(kwCtx), false);
  assert.equal(tenantClaimsSameDay(kwCtx), false);
  assert.ok(
    !/24\s*\/\s*7|same[- ]day/i.test(kwCtx.tenantClaimText ?? ""),
    "SEO keywords must not be included in tenantClaimText",
  );

  const kwVariants = buildDeterministicVariants(
    buildProfile(keywordOnlyWithSeo),
    "emergency",
    kwCtx,
  );
  for (const variant of kwVariants) {
    const text = collectAllStrings(
      variant.sections.map((s) => s.content),
    ).join("\n");
    assert.ok(
      !/24\s*\/\s*7|day\s+and\s+night|any\s*time|same[- ]day/i.test(text),
      `SEO keyword "24/7 plumber" must not unlock 24/7 or same-day copy:\n${text}`,
    );
    assert.equal(
      variant.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
      false,
    );
    assert.equal(
      variant.sections.find((s) => s.section === "booking")?.config
        .urgencyLabel,
      false,
    );
  }

  // 2. Business-hours tenant with string SEO keyword "24/7 plumber" -> also false
  const bizWithSeoString = extractTenantSectionContext({
    brand_config: {
      operating_hours: "Mon-Fri 8AM-5PM",
      seo: {
        target_keywords: "24/7 plumber, emergency plumbing",
        key_phrases: "24/7 plumber near me",
      },
    },
  });
  assert.equal(bizWithSeoString.claims247, false);
  assert.equal(tenantClaims247(bizWithSeoString), false);

  // 3. Explicit tenant-entered claim field (USP) when no hours were entered
  //    STILL unlocks 24/7, proving explicit claim fields remain supported.
  const explicitClaimCtx = extractTenantSectionContext(
    makeFinalCheckPlumber({
      operatingHours: null,
      usp: "24/7 emergency plumbing across Lake County",
    }),
  );
  assert.equal(explicitClaimCtx.claims247, true);
  assert.equal(tenantClaims247(explicitClaimCtx), true);
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fix Round 3 (5079842383)
// ---------------------------------------------------------------------------

test("PR #381 R3 (5079842383): authoritative entered hours and serviceArea override stored non-legacy bento values; stored values stay untouched when none entered", () => {
  const storedSectionsWithStaleValues: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: {
        operatingHours: "Open 24 hours",
        serviceArea: "Old Snapshotted Metro Area",
        brands: ["Rheem"],
      },
    },
    {
      section: "hero",
      enabled: true,
      order: 2,
      config: { variant: "emergency" },
      content: {
        headline: "24/7 Plumbing — Gurnee, IL",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "trust",
      enabled: true,
      order: 3,
      config: { variant: "full-width", urgencyBadge: true },
    },
  ];

  // 1. Stored "Open 24 hours" + authoritative entered "Mon-Fri 8AM-5PM" ->
  //    entered hours WIN on the resolved section and rendered bento helper,
  //    and authoritative entered serviceArea overrides stale stored serviceArea.
  const enteredTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM",
  });
  const enteredCtx = extractTenantSectionContext(enteredTenant);
  assert.equal(enteredCtx.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(enteredCtx.serviceArea, "Gurnee and surrounding Lake County");

  const applied = applyTenantContextToSections(
    storedSectionsWithStaleValues,
    enteredCtx,
  );
  const appliedBento = applied.find((s) => s.section === "bento-emergency");
  assert.ok(appliedBento, "bento-emergency section should exist");
  assert.equal(appliedBento.config.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(
    appliedBento.config.serviceArea,
    "Gurnee and surrounding Lake County",
  );
  assert.deepEqual(appliedBento.config.brands, ["Rheem"]);
  assert.equal(
    resolveBentoOperatingHours(
      enteredTenant as unknown as ResolvedTenant,
      appliedBento.config,
    ),
    "Mon-Fri 8AM-5PM",
  );
  assert.equal(
    resolveBentoServiceArea(
      enteredTenant as unknown as ResolvedTenant,
      appliedBento.config,
    ),
    "Gurnee and surrounding Lake County",
  );
  assert.equal(
    heroContent(applied.find((s) => s.section === "hero"))?.headline,
    "Plumbing — Gurnee, IL",
  );
  assert.equal(
    applied.find((s) => s.section === "trust")?.config.urgencyBadge,
    false,
  );

  // Also verify through resolveSections (live site / preview path)
  const resolved = resolveSections(
    getTemplate("emergency").default_layout_json,
    storedSectionsWithStaleValues,
    enteredCtx,
  );
  const resolvedBento = resolved.find((s) => s.section === "bento-emergency");
  assert.equal(resolvedBento?.config.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(
    resolvedBento?.config.serviceArea,
    "Gurnee and surrounding Lake County",
  );

  // 2. Stored non-legacy value + NO entered hours/serviceArea -> stored values
  //    remain untouched (even when targetLocation is present).
  const noEnteredTenant = makeFinalCheckPlumber({ operatingHours: null });
  delete (noEnteredTenant.brand_config as unknown as Record<string, unknown>)
    .service_area;
  const noEnteredCtx = extractTenantSectionContext(noEnteredTenant);
  assert.equal(noEnteredCtx.operatingHours, null);
  assert.equal(noEnteredCtx.serviceArea, null);
  assert.equal(noEnteredCtx.targetLocation, "Gurnee, IL");

  const untouched = applyTenantContextToSections(
    storedSectionsWithStaleValues,
    noEnteredCtx,
  );
  const untouchedBento = untouched.find((s) => s.section === "bento-emergency");
  assert.equal(untouchedBento?.config.operatingHours, "Open 24 hours");
  assert.equal(
    untouchedBento?.config.serviceArea,
    "Old Snapshotted Metro Area",
  );

  // 3. Missing stored hours/serviceArea + NO entered hours/serviceArea/location
  //    -> stays undefined (no fabrication).
  const emptyBentoSections: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: {},
    },
  ];
  const noContextApplied = applyTenantContextToSections(emptyBentoSections, {
    operatingHours: null,
    serviceArea: null,
    targetLocation: null,
  });
  const noContextBento = noContextApplied.find(
    (s) => s.section === "bento-emergency",
  );
  assert.equal(noContextBento?.config.operatingHours, undefined);
  assert.equal(noContextBento?.config.serviceArea, undefined);

  // 4. Legacy stored serviceArea + NO entered serviceArea + targetLocation ->
  //    still fills from targetLocation ("Serving Gurnee, IL").
  const legacyAreaSections: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { serviceArea: "Serving your local area" },
    },
  ];
  const legacyAreaApplied = applyTenantContextToSections(
    legacyAreaSections,
    noEnteredCtx,
  );
  assert.equal(
    legacyAreaApplied.find((s) => s.section === "bento-emergency")?.config
      .serviceArea,
    "Serving Gurnee, IL",
  );
});

// ---------------------------------------------------------------------------
// 20. PR #381 R4 (5079928876): production admin generator builds `existing`
//     from stored tenant_site_config.active_sections_json (with selected
//     variant fallback) and passes it through to generateSiteVariants.
// ---------------------------------------------------------------------------

test("PR #381 R4 (5079928876): _generate-variants buildExistingVariantInput carries active_sections_json and selected-variant Bento values through generateSiteVariants", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    // 1. active_sections_json primary source with all 5 tenant-entered Bento fields
    const activeSections: SectionConfig[] = [
      {
        id: "hero-1",
        section: "hero",
        enabled: true,
        order: 1,
        config: {},
        content: { headline: "Existing Hero" },
      },
      {
        id: "bento-1",
        section: "bento-emergency",
        enabled: true,
        order: 2,
        config: {
          brands: ["Kohler", "Moen"],
          responseMinutes: 30,
          dispatchFee: 75,
          operatingHours: "Mon-Fri 7AM-6PM",
          serviceArea: "Gurnee and North Shore",
        },
        content: {},
      },
    ];

    const blankHoursTenant = makeFinalCheckPlumber({ operatingHours: null });
    delete (
      blankHoursTenant.brand_config as unknown as Record<string, unknown>
    ).service_area;

    const existingFromActive = buildExistingVariantInput(activeSections, null);
    const activeVariants = await generateSiteVariants(
      blankHoursTenant,
      "Refresh copy",
      "emergency",
      existingFromActive,
    );
    assert.equal(activeVariants.length, 3);
    for (const v of activeVariants) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.ok(bento);
      assert.deepEqual(bento.config.brands, ["Kohler", "Moen"]);
      assert.equal(bento.config.responseMinutes, 30);
      assert.equal(bento.config.dispatchFee, 75);
      assert.equal(bento.config.operatingHours, "Mon-Fri 7AM-6PM");
      assert.equal(bento.config.serviceArea, "Gurnee and North Shore");
    }

    // 2. Partial active_sections_json (only Tier 1 hours/area) + selected variant
    //    holding client-edited brands/responseMinutes/dispatchFee -> merged cleanly,
    //    while authoritative entered tenant hours/area still take precedence.
    const tier1Active: SectionConfig[] = [
      {
        id: "bento-tier1",
        section: "bento-emergency",
        enabled: true,
        order: 2,
        config: {
          operatingHours: "Open 24 hours",
          serviceArea: "Old Snapshotted Area",
        },
        content: {},
      },
    ];
    const selectedVariantSections: SectionConfig[] = [
      {
        id: "bento-selected",
        section: "bento-emergency",
        enabled: true,
        order: 2,
        config: {
          brands: ["Bradford White", "Navien"],
          responseMinutes: 25,
          dispatchFee: 65,
        },
        content: {},
      },
    ];

    const enteredTenant = makeFinalCheckPlumber({
      operatingHours: "Mon-Fri 8AM-5PM",
    });
    const mergedExisting = buildExistingVariantInput(
      tier1Active,
      selectedVariantSections,
    );
    const mergedVariants = await generateSiteVariants(
      enteredTenant,
      "Refresh copy",
      "emergency",
      mergedExisting,
    );
    for (const v of mergedVariants) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.ok(bento);
      assert.deepEqual(bento.config.brands, ["Bradford White", "Navien"]);
      assert.equal(bento.config.responseMinutes, 25);
      assert.equal(bento.config.dispatchFee, 65);
      assert.equal(bento.config.operatingHours, "Mon-Fri 8AM-5PM");
      assert.equal(
        bento.config.serviceArea,
        "Gurnee and surrounding Lake County",
      );
    }

    // 3. Empty/absent stored sections -> buildExistingVariantInput returns undefined
    //    and generateSiteVariants fabricates no optional Bento values.
    assert.equal(buildExistingVariantInput(null, null), undefined);
    assert.equal(buildExistingVariantInput([], []), undefined);
    const freshVariants = await generateSiteVariants(
      enteredTenant,
      undefined,
      "emergency",
      buildExistingVariantInput([], null),
    );
    for (const v of freshVariants) {
      const bento = v.sections.find((s) => s.section === "bento-emergency");
      assert.ok(bento);
      assert.equal(bento.config.brands, undefined);
      assert.equal(bento.config.responseMinutes, undefined);
      assert.equal(bento.config.dispatchFee, undefined);
    }
  } finally {
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

// ---------------------------------------------------------------------------
// 21. PR #381 R5 (5080033916): ONE shared claim-authority derivation across
//     registry.ts (applyTenantContextToSections) and generate-site-content.ts
//     (deterministic + AI/sanitized generation paths).
// ---------------------------------------------------------------------------

test("PR #381 R5 (5080033916): registry and generator paths agree on 24/7 and same-day claim authority", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  const makeStoredSections = (operatingHours: string): SectionConfig[] => [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { operatingHours },
    },
    {
      section: "hero",
      enabled: true,
      order: 2,
      config: { variant: "emergency" },
      content: {
        eyebrow: "24/7 Plumbing — Gurnee, IL",
        headline: "24/7 Plumbing — Gurnee, IL",
        subheadline:
          "Reach us any time — we respond to Gurnee, IL emergencies fast.",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "trust",
      enabled: true,
      order: 3,
      config: { variant: "full-width", urgencyBadge: true },
    },
    {
      section: "how-it-works",
      enabled: true,
      order: 4,
      config: { variant: "steps-numbered" },
      content: {
        steps: [
          { title: "Call Us", description: "Tell us what happened." },
          { title: "We Dispatch", description: "We route a local tech." },
          { title: "Same-Day Resolve", description: "Same-day repair." },
        ],
      },
    },
    {
      section: "booking",
      enabled: true,
      order: 5,
      config: { variant: "modal-trigger", urgencyLabel: true },
      content: {
        headline: "24/7 Plumbing — Gurnee, IL",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "faq",
      enabled: true,
      order: 6,
      config: {},
      content: {
        items: [
          {
            question: "Do you offer 24/7 emergency service?",
            answer:
              "Yes — Final Check Plumbing LLC responds to emergency calls day and night.",
          },
        ],
      },
    },
  ];

  let lastGeminiPrompt = "";
  const installGeminiMock = (): void => {
    const makeAiVariant = (idx: number) => ({
      variantIndex: idx,
      variantLabel: `24/7 Emergency Variant ${idx}`,
      variantRationale:
        "Highlights 24/7 availability day and night with Same-Day Resolve.",
      templateSlug: "emergency",
      sections: makeStoredSections("Open 24 hours"),
    });
    globalThis.fetch = (async (_input, init) => {
      try {
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          contents?: Array<{ parts?: Array<{ text?: string }> }>;
        };
        lastGeminiPrompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
      } catch {
        lastGeminiPrompt = "";
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify([
                      makeAiVariant(1),
                      makeAiVariant(2),
                      makeAiVariant(3),
                    ]),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
  };

  try {
    // -----------------------------------------------------------------------
    // Case 1: Stored "24/7" + NO entered hours -> fallback applies in BOTH
    //         registry and generator (deterministic + AI) paths.
    // -----------------------------------------------------------------------
    const blankTenant = makeFinalCheckPlumber({ operatingHours: null });
    const blankCtx = extractTenantSectionContext(blankTenant);
    const stored247 = makeStoredSections("24/7");

    assert.equal(extractStoredBentoOperatingHours(stored247), "24/7");
    const fallbackAuth = resolveTenantClaimAuthority(blankCtx, "24/7");
    assert.deepEqual(fallbackAuth, {
      effectiveOperatingHours: "24/7",
      allow247: true,
      allowSameDay: false,
    });
    assert.equal(tenantClaims247(blankCtx, "24/7"), true);
    assert.equal(tenantClaimsSameDay(blankCtx, "24/7"), false);

    // Registry path
    const regFallback = applyTenantContextToSections(stored247, blankCtx);
    assert.equal(
      regFallback.find((s) => s.section === "bento-emergency")?.config
        .operatingHours,
      "24/7",
    );
    assert.equal(
      heroContent(regFallback.find((s) => s.section === "hero"))
        ?.primaryCtaLabel,
      "Book Now — Available 24/7",
    );
    assert.equal(
      regFallback.find((s) => s.section === "trust")?.config.urgencyBadge,
      true,
    );
    assert.equal(
      regFallback.find((s) => s.section === "booking")?.config.urgencyLabel,
      true,
    );
    assert.equal(
      faqContent(regFallback.find((s) => s.section === "faq"))?.items?.[0]
        ?.question,
      "Do you offer 24/7 emergency service?",
    );
    assert.equal(
      howItWorksContent(
        regFallback.find((s) => s.section === "how-it-works"),
      )?.steps?.[2]?.title,
      "We Resolve It",
    );

    // Deterministic generator path
    delete process.env.GEMINI_API_KEY;
    const detFallback = await generateSiteVariants(
      blankTenant,
      undefined,
      "emergency",
      stored247,
    );
    assert.equal(detFallback.length, 3);
    for (const v of detFallback) {
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "24/7",
      );
      assert.equal(
        heroContent(v.sections.find((s) => s.section === "hero"))?.eyebrow,
        "24/7 Plumbing — Gurnee, IL",
      );
      assert.equal(
        heroContent(v.sections.find((s) => s.section === "hero"))
          ?.primaryCtaLabel,
        "Book Now — Available 24/7",
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        true,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        true,
      );
      assert.equal(
        faqContent(v.sections.find((s) => s.section === "faq"))?.items?.[0]
          ?.question,
        "Do you offer 24/7 emergency service?",
      );
      assert.equal(
        howItWorksContent(
          v.sections.find((s) => s.section === "how-it-works"),
        )?.steps?.[2]?.title,
        "We Resolve It",
      );
    }

    // AI generator path
    process.env.GEMINI_API_KEY = "test-key";
    installGeminiMock();
    const aiFallback = await generateSiteVariants(
      blankTenant,
      undefined,
      "emergency",
      stored247,
    );
    assert.equal(aiFallback.length, 3);
    assert.ok(
      !/Do NOT claim 24\/7/i.test(lastGeminiPrompt),
      "Gemini prompt should allow 24/7 when stored fallback hours are 24/7 and no entered hours exist",
    );
    assert.match(lastGeminiPrompt, /Operating hours: 24\/7/);
    for (const v of aiFallback) {
      assert.match(v.variantLabel, /24\/7/);
      assert.match(v.variantRationale, /24\/7/);
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "24/7",
      );
      assert.equal(
        heroContent(v.sections.find((s) => s.section === "hero"))
          ?.primaryCtaLabel,
        "Book Now — Available 24/7",
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        true,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        true,
      );
      assert.equal(
        faqContent(v.sections.find((s) => s.section === "faq"))?.items?.[0]
          ?.question,
        "Do you offer 24/7 emergency service?",
      );
      assert.equal(
        howItWorksContent(
          v.sections.find((s) => s.section === "how-it-works"),
        )?.steps?.[2]?.title,
        "We Resolve It",
      );
    }

    // Same-day stored fallback also agrees across registry + deterministic + AI
    const stored247SameDay = makeStoredSections("24/7 Same-Day Service");
    assert.equal(tenantClaimsSameDay(blankCtx, "24/7 Same-Day Service"), true);
    const regSameDay = applyTenantContextToSections(stored247SameDay, blankCtx);
    assert.equal(
      howItWorksContent(
        regSameDay.find((s) => s.section === "how-it-works"),
      )?.steps?.[2]?.title,
      "Same-Day Resolve",
    );
    delete process.env.GEMINI_API_KEY;
    const detSameDay = await generateSiteVariants(
      blankTenant,
      undefined,
      "emergency",
      stored247SameDay,
    );
    assert.equal(
      howItWorksContent(
        detSameDay[0].sections.find((s) => s.section === "how-it-works"),
      )?.steps?.[2]?.title,
      "Same-Day Resolve",
    );
    const aiSameDay = sanitizeVariants(
      [
        {
          variantIndex: 1,
          variantLabel: "24/7 Same-Day Emergency",
          variantRationale: "Same-Day Resolve 24/7.",
          templateSlug: "emergency",
          sections: makeStoredSections("Open 24 hours"),
        },
      ],
      buildProfile(blankTenant),
      "emergency",
      blankCtx,
      { operatingHours: "24/7 Same-Day Service" },
    );
    assert.match(aiSameDay[0].variantLabel, /Same-Day/i);
    assert.equal(
      howItWorksContent(
        aiSameDay[0].sections.find((s) => s.section === "how-it-works"),
      )?.steps?.[2]?.title,
      "Same-Day Resolve",
    );

    // -----------------------------------------------------------------------
    // Case 2: Stored "24/7" + entered business hours -> entered wins in BOTH
    //         registry and generator (deterministic + AI) paths.
    // -----------------------------------------------------------------------
    const bizTenant = makeFinalCheckPlumber({
      operatingHours: "Mon-Fri 8AM-5PM",
    });
    const bizCtx = extractTenantSectionContext(bizTenant);

    assert.deepEqual(resolveTenantClaimAuthority(bizCtx, "24/7"), {
      effectiveOperatingHours: "Mon-Fri 8AM-5PM",
      allow247: false,
      allowSameDay: false,
    });
    assert.equal(tenantClaims247(bizCtx, "24/7"), false);
    assert.equal(tenantClaimsSameDay(bizCtx, "24/7 Same-Day Service"), false);

    // Registry path
    const regBiz = applyTenantContextToSections(stored247, bizCtx);
    assert.equal(
      regBiz.find((s) => s.section === "bento-emergency")?.config
        .operatingHours,
      "Mon-Fri 8AM-5PM",
    );
    assert.equal(
      heroContent(regBiz.find((s) => s.section === "hero"))?.primaryCtaLabel,
      "Book Now",
    );
    assert.equal(
      regBiz.find((s) => s.section === "trust")?.config.urgencyBadge,
      false,
    );
    assert.equal(
      regBiz.find((s) => s.section === "booking")?.config.urgencyLabel,
      false,
    );
    assert.equal(
      faqContent(regBiz.find((s) => s.section === "faq"))?.items?.[0]?.question,
      "Do you handle emergencies?",
    );

    // Deterministic generator path
    delete process.env.GEMINI_API_KEY;
    const detBiz = await generateSiteVariants(
      bizTenant,
      undefined,
      "emergency",
      stored247,
    );
    for (const v of detBiz) {
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "Mon-Fri 8AM-5PM",
      );
      const detBizText = collectAllStrings(
        v.sections.map((s) => s.content),
      ).join("\n");
      assert.ok(
        !/24\s*\/\s*7|day\s+and\s+night|any\s*time|same[- ]day/i.test(
          detBizText,
        ),
        `Entered business hours must override stored 24/7 in deterministic path:\n${detBizText}`,
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        false,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        false,
      );
    }

    // AI generator path
    process.env.GEMINI_API_KEY = "test-key";
    installGeminiMock();
    const aiBiz = await generateSiteVariants(
      bizTenant,
      undefined,
      "emergency",
      stored247,
    );
    assert.match(lastGeminiPrompt, /Do NOT claim 24\/7/i);
    assert.match(lastGeminiPrompt, /Operating hours: Mon-Fri 8AM-5PM/);
    for (const v of aiBiz) {
      assert.ok(!/24\s*\/\s*7/i.test(v.variantLabel));
      assert.ok(!/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(v.variantRationale));
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "Mon-Fri 8AM-5PM",
      );
      const aiBizText = collectAllStrings(
        v.sections.map((s) => s.content),
      ).join("\n");
      assert.ok(
        !/24\s*\/\s*7|day\s+and\s+night|any\s*time|same[- ]day/i.test(aiBizText),
        `Entered business hours must override stored 24/7 in AI path:\n${aiBizText}`,
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        false,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        false,
      );
    }

    // Nested onboarding_data entered business hours (no top-level hours) ALSO
    // beat stored "24/7" in both registry and generator paths.
    const nestedOnboardingTenant = {
      ...blankTenant,
      onboarding_data: { operating_hours: "Mon-Fri 9AM-5PM" },
    } as unknown as WaasTenant;
    const nestedCtx = extractTenantSectionContext(nestedOnboardingTenant);
    assert.equal(nestedCtx.operatingHours, "Mon-Fri 9AM-5PM");
    assert.equal(tenantClaims247(nestedCtx, "24/7"), false);
    const regNested = applyTenantContextToSections(stored247, nestedCtx);
    assert.equal(
      regNested.find((s) => s.section === "trust")?.config.urgencyBadge,
      false,
    );
    delete process.env.GEMINI_API_KEY;
    const detNested = await generateSiteVariants(
      nestedOnboardingTenant,
      undefined,
      "emergency",
      stored247,
    );
    assert.equal(
      detNested[0].sections.find((s) => s.section === "trust")?.config
        .urgencyBadge,
      false,
    );
    assert.equal(
      heroContent(detNested[0].sections.find((s) => s.section === "hero"))
        ?.primaryCtaLabel,
      "Book Now",
    );

    // -----------------------------------------------------------------------
    // Case 3: Entered 24/7 hours -> claims allowed in BOTH registry and
    //         generator (deterministic + AI) paths, even over stale stored
    //         business hours.
    // -----------------------------------------------------------------------
    const entered247Tenant = makeFinalCheckPlumber({ operatingHours: "24/7" });
    const entered247Ctx = extractTenantSectionContext(entered247Tenant);
    const storedStaleBiz = makeStoredSections("Mon-Fri 8AM-5PM");

    assert.deepEqual(resolveTenantClaimAuthority(entered247Ctx, "Mon-Fri 8AM-5PM"), {
      effectiveOperatingHours: "24/7",
      allow247: true,
      allowSameDay: false,
    });
    assert.equal(tenantClaims247(entered247Ctx, "Mon-Fri 8AM-5PM"), true);

    // Registry path
    const reg247 = applyTenantContextToSections(storedStaleBiz, entered247Ctx);
    assert.equal(
      reg247.find((s) => s.section === "bento-emergency")?.config
        .operatingHours,
      "24/7",
    );
    assert.equal(
      heroContent(reg247.find((s) => s.section === "hero"))?.primaryCtaLabel,
      "Book Now — Available 24/7",
    );
    assert.equal(
      reg247.find((s) => s.section === "trust")?.config.urgencyBadge,
      true,
    );
    assert.equal(
      reg247.find((s) => s.section === "booking")?.config.urgencyLabel,
      true,
    );
    assert.equal(
      faqContent(reg247.find((s) => s.section === "faq"))?.items?.[0]?.question,
      "Do you offer 24/7 emergency service?",
    );

    // Deterministic generator path
    delete process.env.GEMINI_API_KEY;
    const det247 = await generateSiteVariants(
      entered247Tenant,
      undefined,
      "emergency",
      storedStaleBiz,
    );
    for (const v of det247) {
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "24/7",
      );
      assert.equal(
        heroContent(v.sections.find((s) => s.section === "hero"))
          ?.primaryCtaLabel,
        "Book Now — Available 24/7",
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        true,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        true,
      );
      assert.equal(
        faqContent(v.sections.find((s) => s.section === "faq"))?.items?.[0]
          ?.question,
        "Do you offer 24/7 emergency service?",
      );
    }

    // AI generator path
    process.env.GEMINI_API_KEY = "test-key";
    installGeminiMock();
    const ai247 = await generateSiteVariants(
      entered247Tenant,
      undefined,
      "emergency",
      storedStaleBiz,
    );
    assert.ok(!/Do NOT claim 24\/7/i.test(lastGeminiPrompt));
    assert.match(lastGeminiPrompt, /Operating hours: 24\/7/);
    for (const v of ai247) {
      assert.match(v.variantLabel, /24\/7/);
      assert.match(v.variantRationale, /day and night/i);
      assert.equal(
        v.sections.find((s) => s.section === "bento-emergency")?.config
          .operatingHours,
        "24/7",
      );
      assert.equal(
        heroContent(v.sections.find((s) => s.section === "hero"))
          ?.primaryCtaLabel,
        "Book Now — Available 24/7",
      );
      assert.equal(
        v.sections.find((s) => s.section === "trust")?.config.urgencyBadge,
        true,
      );
      assert.equal(
        v.sections.find((s) => s.section === "booking")?.config.urgencyLabel,
        true,
      );
    }

    // Rule (3) guard: SEO keywords + legacy stored placeholder never unlock
    // 24/7 or same-day in either path.
    const seoOnlyTenant = {
      ...blankTenant,
      brand_config: {
        ...(blankTenant.brand_config as unknown as Record<string, unknown>),
        seo: {
          target_keywords: ["24/7 plumber", "same-day drain cleaning"],
          key_phrases: ["24/7 emergency plumber"],
        },
      },
    } as unknown as WaasTenant;
    const seoCtx = extractTenantSectionContext(seoOnlyTenant);
    const legacyStored = makeStoredSections("24/7 Priority Support");
    assert.equal(extractStoredBentoOperatingHours(legacyStored), null);
    assert.deepEqual(
      resolveTenantClaimAuthority(seoCtx, "24/7 Priority Support"),
      { effectiveOperatingHours: null, allow247: false, allowSameDay: false },
    );
    const regSeo = applyTenantContextToSections(legacyStored, seoCtx);
    assert.equal(
      regSeo.find((s) => s.section === "trust")?.config.urgencyBadge,
      false,
    );
    delete process.env.GEMINI_API_KEY;
    const detSeo = await generateSiteVariants(
      seoOnlyTenant,
      undefined,
      "emergency",
      legacyStored,
    );
    assert.equal(
      detSeo[0].sections.find((s) => s.section === "trust")?.config
        .urgencyBadge,
      false,
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fix Round 6 (5080131607):
// `generate-initial-site/tier2.ts` routes initial-site Gemini prompt, section
// sanitization, and variant metadata through the shared derivation and
// tenant-only bento-emergency rules while preserving legitimate config fields.
// ---------------------------------------------------------------------------
test("PR #381 R6 (5080131607): tier2-sanitized sections for a business-hours tenant carry no 24/7 claims and no invented fee/response/brand values", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  const bizTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM",
    usp: "Dependable local plumbing for Gurnee homeowners",
  });
  const bizCtx = extractTenantSectionContext(bizTenant);
  const bizProfile = buildInitialSiteProfile(bizTenant);
  const emergencyTemplate = getTemplate("emergency");

  // Build realistic Tier 1 variant for the business-hours tenant (no brands,
  // no responseMinutes, no dispatchFee; entered operating hours & serviceArea).
  const tier1Base = buildDeterministicVariants(
    buildProfile(bizTenant),
    "emergency",
    bizCtx,
  )[0];
  assert.ok(tier1Base, "tier1 base variant should exist");

  // Raw AI payload that attempts to hallucinate 24/7 & same-day claims,
  // fabricated reviews, AND invented bento-emergency fee/response/brands —
  // while also carrying legitimate config fields to preserve.
  const rawAiSections = [
    {
      section: "hero",
      enabled: true,
      order: 1,
      config: { variant: "centered", showCta: true },
      content: {
        eyebrow: "24/7 Emergency Plumbing",
        headline: "24/7 Same-Day Plumbing in Gurnee",
        subheadline: "Reach us any time — available 24 hours a day and night.",
        primaryCtaLabel: "Call Now — Available 24/7",
      },
    },
    {
      section: "bento-emergency",
      enabled: true,
      order: 2,
      config: {
        visualDirection: "calm",
        emergencyLabel: "Priority Dispatch",
        standardLabel: "Standard Scheduling",
        operatingHours: "24/7",
        serviceArea: "Nationwide",
        responseMinutes: 30,
        dispatchFee: 79,
        brands: ["Kohler", "Moen", "Rheem"],
      },
      content: {
        eyebrow: "24/7 Dispatch",
        headline: "Same-Day Emergency Plumbing",
      },
    },
    {
      section: "services",
      enabled: true,
      order: 3,
      config: {
        columns: 2,
        showIcons: false,
        fallbackOperatingHours: "24/7",
      },
      content: {
        headline: "24/7 Plumbing Services",
        items: [
          {
            title: "24/7 Emergency Drain Clearing",
            description: "Same-day repair available day and night.",
          },
        ],
      },
    },
    {
      section: "trust",
      enabled: true,
      order: 4,
      config: { urgencyBadge: true, columns: 4 },
      content: {
        headline: "24/7 Trusted Plumbers",
        badges: [{ label: "24/7 Response", sub: "Same-day service available" }],
      },
    },
    {
      section: "booking",
      enabled: true,
      order: 5,
      config: { urgencyLabel: true, showCalendar: true },
      content: {
        headline: "Book 24/7 Plumbing Help",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "faq",
      enabled: true,
      order: 6,
      config: {},
      content: {
        items: [
          {
            question: "Do you offer 24/7 emergency service?",
            answer: "Yes, we are available 24/7 with same-day resolution.",
          },
        ],
      },
    },
    {
      section: "reviews",
      enabled: true,
      order: 7,
      config: {},
      content: {
        headline: "Customer Reviews",
        reviews: [{ author: "Fake AI User", rating: 5, text: "Amazing 24/7!" }],
      },
    },
  ];

  // 1. Direct sanitizeTier2Sections test (using profile + tier1.sections,
  //    without explicit tenantContext — mirrors production Tier 2 caller).
  const sanitizedBiz = sanitizeTier2Sections(rawAiSections, {
    profile: bizProfile,
    tier1Sections: tier1Base.sections,
  });

  const bizHero = sanitizedBiz.find((s) => s.section === "hero");
  const bizBento = sanitizedBiz.find((s) => s.section === "bento-emergency");
  const bizServices = sanitizedBiz.find((s) => s.section === "services");
  const bizTrust = sanitizedBiz.find((s) => s.section === "trust");
  const bizBooking = sanitizedBiz.find((s) => s.section === "booking");
  const bizFaq = sanitizedBiz.find((s) => s.section === "faq");
  const bizReviews = sanitizedBiz.find((s) => s.section === "reviews");

  // No 24/7 or same-day claims anywhere in sanitized sections
  const bizCopyStrings = collectAllStrings(sanitizedBiz.map((s) => s.content));
  for (const text of bizCopyStrings) {
    assert.ok(
      !/24\s*\/\s*7|24\s*hours?|day\s+and\s+night|any\s*time|same[- ]day/i.test(
        text,
      ),
      `Tier 2 business-hours copy must not contain ungated 24/7 or same-day claims, got: "${text}"`,
    );
  }

  // No invented bento fee / response / brands; hours & service area restored
  assert.equal(bizBento?.config.responseMinutes, undefined);
  assert.equal(bizBento?.config.dispatchFee, undefined);
  assert.equal(bizBento?.config.brands, undefined);
  assert.equal(bizBento?.config.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(
    bizBento?.config.serviceArea,
    "Gurnee and surrounding Lake County",
  );

  // Legitimate config fields preserved across sections
  assert.equal(bizHero?.config.variant, "centered");
  assert.equal(bizHero?.config.showCta, true);
  assert.equal(bizBento?.config.visualDirection, "calm");
  assert.equal(bizBento?.config.emergencyLabel, "Priority Dispatch");
  assert.equal(bizBento?.config.standardLabel, "Standard Scheduling");
  assert.equal(bizServices?.config.columns, 2);
  assert.equal(bizServices?.config.showIcons, false);
  // AI's injected fallbackOperatingHours ("24/7") was dropped; because profile
  // carries no entered operatingHours field, applyTenantContextToSections
  // propagates Tier 1's stored business-hours fallback ("Mon-Fri 8AM-5PM").
  assert.equal(bizServices?.config.fallbackOperatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(bizTrust?.config.columns, 4);
  assert.equal(bizTrust?.config.urgencyBadge, false);
  assert.equal(bizBooking?.config.showCalendar, true);
  assert.equal(bizBooking?.config.urgencyLabel, false);
  assert.equal(faqContent(bizFaq)?.items?.[0]?.question, "Do you handle emergencies?");
  assert.equal(
    (bizReviews?.content as Record<string, unknown> | undefined)?.reviews,
    undefined,
    "Tier 2 sanitizer must still strip fabricated reviews",
  );

  // When explicit tenantContext with entered hours is supplied,
  // fallbackOperatingHours is cleared entirely (entered hours always win).
  const sanitizedWithCtx = sanitizeTier2Sections(rawAiSections, {
    tenantContext: bizCtx,
    tier1Sections: tier1Base.sections,
  });
  assert.equal(
    sanitizedWithCtx.find((s) => s.section === "services")?.config
      .fallbackOperatingHours,
    undefined,
  );

  // 2. Full runGeminiEnhancement path (mocked Gemini + fake Supabase):
  //    proves prompt gating, section sanitization, and variant metadata gating.
  let capturedPrompt = "";
  const state = {
    variantRow: {
      id: "var-r6-1",
      tenant_id: bizTenant.id,
      variant_index: tier1Base.variantIndex,
      status: "selected",
      template_slug: tier1Base.templateSlug,
      sections_json: tier1Base.sections,
      variant_label: tier1Base.variantLabel,
      variant_rationale: tier1Base.variantRationale,
      generation_notes: "tier1_deterministic",
      updated_at: "2026-12-28T00:00:00.000Z",
    } as Record<string, unknown>,
    configRow: {
      id: "cfg-r6-1",
      tenant_id: bizTenant.id,
      template_id: "tpl-emergency",
      client_selected_template_slug: "emergency",
      active_sections_json: tier1Base.sections,
      updated_at: "2026-12-28T00:00:00.000Z",
    } as Record<string, unknown>,
  };

  const makeChain = (
    onExec: (
      filters: Array<{ col: string; val: unknown; isNull?: boolean }>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>,
  ) => {
    const filters: Array<{ col: string; val: unknown; isNull?: boolean }> = [];
    const chain = {
      eq(col: string, val: unknown) {
        filters.push({ col, val });
        return chain;
      },
      is(col: string, val: unknown) {
        filters.push({ col, val, isNull: true });
        return chain;
      },
      async maybeSingle() {
        return onExec(filters);
      },
      async select() {
        return onExec(filters);
      },
      then(
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) {
        return onExec(filters).then(resolve, reject);
      },
    };
    return chain;
  };

  const matches = (
    row: Record<string, unknown>,
    filters: Array<{ col: string; val: unknown; isNull?: boolean }>,
  ) =>
    filters.every((f) =>
      f.isNull
        ? row[f.col] === null || row[f.col] === undefined
        : row[f.col] === f.val,
    );

  const fakeSupabase: SiteTemplateDbClient = {
    from(table: string) {
      if (table === "tenant_site_variants") {
        return {
          select() {
            return makeChain(async (filters) => ({
              data: matches(state.variantRow, filters)
                ? { ...state.variantRow }
                : null,
              error: null,
            }));
          },
          update(patch: Record<string, unknown>) {
            return makeChain(async (filters) => {
              if (!matches(state.variantRow, filters)) {
                return { data: [], error: null };
              }
              Object.assign(state.variantRow, patch);
              return { data: [{ id: state.variantRow.id }], error: null };
            });
          },
        };
      }
      if (table === "tenant_site_config") {
        return {
          select() {
            return makeChain(async (filters) => ({
              data: matches(state.configRow, filters)
                ? { ...state.configRow }
                : null,
              error: null,
            }));
          },
          update(patch: Record<string, unknown>) {
            return makeChain(async (filters) => {
              if (!matches(state.configRow, filters)) {
                return { data: [], error: null };
              }
              Object.assign(state.configRow, patch);
              return { data: [{ id: state.configRow.id }], error: null };
            });
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  try {
    process.env.GEMINI_API_KEY = "test-tier2-key";
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      capturedPrompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      variantLabel: "24/7 Same-Day Emergency Plumbing",
                      variantRationale:
                        "Available day and night for same-day emergency repairs.",
                      sections: rawAiSections,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    await runGeminiEnhancement(
      bizTenant.id,
      tier1Base,
      bizProfile,
      emergencyTemplate,
      fakeSupabase,
    );

    assert.equal(state.configRow.ai_enhancement_status, "completed");
    assert.equal(state.variantRow.generation_notes, "tier2_gemini");
    assert.match(capturedPrompt, /Do NOT claim 24\/7/i);
    assert.match(capturedPrompt, /Do NOT claim same-day/i);
    assert.match(capturedPrompt, /Operating hours: Mon-Fri 8AM-5PM/);
    assert.ok(
      !/Use urgency language throughout: "fast", "24\/7"/i.test(capturedPrompt),
      "Tier 2 prompt must not instruct Gemini to write 24/7 copy for a business-hours tenant",
    );

    // Variant metadata is also claim-gated
    assert.ok(
      !/24\s*\/\s*7|same[- ]day/i.test(String(state.variantRow.variant_label)),
      `Tier 2 variant_label must be gated, got: ${String(state.variantRow.variant_label)}`,
    );
    assert.ok(
      !/day\s+and\s+night|same[- ]day/i.test(
        String(state.variantRow.variant_rationale),
      ),
      `Tier 2 variant_rationale must be gated, got: ${String(state.variantRow.variant_rationale)}`,
    );

    // Persisted active_sections_json has no 24/7 claims and no invented fee/response/brands
    const persisted = state.configRow.active_sections_json as SectionConfig[];
    const persistedBento = persisted.find(
      (s) => s.section === "bento-emergency",
    );
    assert.equal(persistedBento?.config.responseMinutes, undefined);
    assert.equal(persistedBento?.config.dispatchFee, undefined);
    assert.equal(persistedBento?.config.brands, undefined);
    assert.equal(persistedBento?.config.operatingHours, "Mon-Fri 8AM-5PM");
    assert.equal(persistedBento?.config.visualDirection, "calm");
    for (const text of collectAllStrings(persisted.map((s) => s.content))) {
      assert.ok(
        !/24\s*\/\s*7|24\s*hours?|day\s+and\s+night|any\s*time|same[- ]day/i.test(
          text,
        ),
        `Persisted Tier 2 copy must be claim-gated, got: "${text}"`,
      );
    }

    // 3. Tenant WITH entered bento values + 24/7 stored hours (and supplied
    //    blank-hours tenantContext — per PR #381 R8 5080908068, stored-value
    //    fallback authority applies only when tenantContext is supplied) keeps
    //    tenant-entered values (never replaced by AI) and preserves authorized
    //    24/7 copy.
    const tier1WithTenantBento: SectionConfig[] = [
      {
        section: "bento-emergency",
        enabled: true,
        order: 1,
        config: {
          operatingHours: "24/7",
          responseMinutes: 40,
          dispatchFee: 65,
          brands: ["Navien", "Rinnai"],
          serviceArea: "Lake County, IL",
        },
      },
    ];
    const blankHoursCtx = extractTenantSectionContext(
      makeFinalCheckPlumber({ operatingHours: null }),
    );
    const sanitized247 = sanitizeTier2Sections(rawAiSections, {
      tenantContext: blankHoursCtx,
      tier1Sections: tier1WithTenantBento,
    });
    const bento247 = sanitized247.find((s) => s.section === "bento-emergency");
    assert.equal(bento247?.config.responseMinutes, 40);
    assert.equal(bento247?.config.dispatchFee, 65);
    assert.deepEqual(bento247?.config.brands, ["Navien", "Rinnai"]);
    assert.equal(bento247?.config.operatingHours, "24/7");
    assert.equal(bento247?.config.visualDirection, "calm");
    assert.match(
      heroContent(sanitized247.find((s) => s.section === "hero"))?.headline ??
        "",
      /24\/7/,
    );
    // Same-day was still not authorized, so Same-Day is neutralized
    assert.ok(
      !/same[- ]day/i.test(
        heroContent(sanitized247.find((s) => s.section === "hero"))?.headline ??
          "",
      ),
    );
    assert.equal(
      sanitized247.find((s) => s.section === "trust")?.config.urgencyBadge,
      true,
    );

    // Without tenantContext/profile, stored "24/7" stays conservative (neutral copy)
    const sanitizedNoCtx = sanitizeTier2Sections(rawAiSections, {
      tier1Sections: tier1WithTenantBento,
    });
    assert.ok(
      !/24\s*\/\s*7/i.test(
        heroContent(sanitizedNoCtx.find((s) => s.section === "hero"))
          ?.headline ?? "",
      ),
    );
    assert.equal(
      sanitizedNoCtx.find((s) => s.section === "trust")?.config.urgencyBadge,
      false,
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fix Round 6 (5080131641):
// `ServiceGrid` uses the single shared `resolveTenantClaimAuthority` derivation
// including the non-legacy stored `bento-emergency.config.operatingHours`
// fallback when no entered hours exist, so renderer and generation agree.
// ---------------------------------------------------------------------------
test("PR #381 R6 (5080131641): ServiceGrid fallback decision matches shared derivation for stored-24/7-no-entered-hours and entered-business-hours", () => {
  const claimBearingServicesContent = {
    items: [
      {
        title: "24/7 Emergency Drain Clearing",
        description: "Same-day repair available day and night.",
      },
    ],
  };

  const makePageSections = (bentoHours: string): SectionConfig[] => [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { operatingHours: bentoHours },
    },
    {
      section: "services",
      enabled: true,
      order: 2,
      config: { columns: 3, showIcons: true },
      content: claimBearingServicesContent,
    },
  ];

  // Case 1: Stored "24/7" + NO entered hours on tenant.
  // Shared derivation authorizes 24/7 via stored fallback (and keeps same-day false).
  const noEnteredHoursTenant = makeFinalCheckPlumber({
    operatingHours: null,
    usp: "Dependable local plumbing for Gurnee homeowners",
  }) as unknown as ResolvedTenant;
  const noEnteredCtx = extractTenantSectionContext(noEnteredHoursTenant);
  const stored247Sections = makePageSections("24/7");

  assert.deepEqual(resolveTenantClaimAuthority(noEnteredCtx, "24/7"), {
    effectiveOperatingHours: "24/7",
    allow247: true,
    allowSameDay: false,
  });

  // (1a) Renderer path through applyTenantContextToSections -> SectionRenderer -> ServiceGrid({ config })
  const applied247 = applyTenantContextToSections(
    stored247Sections,
    noEnteredCtx,
  );
  const appliedServices247 = applied247.find((s) => s.section === "services");
  assert.equal(appliedServices247?.config.fallbackOperatingHours, "24/7");
  const itemsViaAppliedConfig = resolveServiceGridItems(
    noEnteredHoursTenant,
    claimBearingServicesContent,
    { config: appliedServices247?.config },
  );
  assert.equal(itemsViaAppliedConfig[0]?.label, "24/7 Emergency Drain Clearing");
  assert.match(itemsViaAppliedConfig[0]?.description ?? "", /day and night/i);
  assert.ok(
    !/same[- ]day/i.test(itemsViaAppliedConfig[0]?.description ?? ""),
    "Ungated same-day must remain neutralized when stored hours only say 24/7",
  );

  // (1b) Direct sections / fallbackOperatingHours passed to resolveServiceGridItems
  const itemsViaSections = resolveServiceGridItems(
    noEnteredHoursTenant,
    claimBearingServicesContent,
    stored247Sections,
  );
  assert.equal(itemsViaSections[0]?.label, "24/7 Emergency Drain Clearing");

  const itemsViaDirectFallback = resolveServiceGridItems(
    noEnteredHoursTenant,
    claimBearingServicesContent,
    "24/7",
  );
  assert.equal(itemsViaDirectFallback[0]?.label, "24/7 Emergency Drain Clearing");

  // (1c) Stored "24/7 Same-Day Service" authorizes both 24/7 and same-day
  const stored247SameDay = makePageSections("24/7 Same-Day Service");
  assert.deepEqual(
    resolveTenantClaimAuthority(noEnteredCtx, "24/7 Same-Day Service"),
    {
      effectiveOperatingHours: "24/7 Same-Day Service",
      allow247: true,
      allowSameDay: true,
    },
  );
  const items247SameDay = resolveServiceGridItems(
    noEnteredHoursTenant,
    claimBearingServicesContent,
    stored247SameDay,
  );
  assert.equal(items247SameDay[0]?.label, "24/7 Emergency Drain Clearing");
  assert.match(items247SameDay[0]?.description ?? "", /Same-day/i);

  // Case 2: Stored "24/7" + entered business hours ("Mon-Fri 8AM-5PM").
  // Shared derivation lets entered business hours win over stored "24/7".
  const enteredBizTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM",
    usp: "Dependable local plumbing for Gurnee homeowners",
  }) as unknown as ResolvedTenant;
  const enteredBizCtx = extractTenantSectionContext(enteredBizTenant);
  assert.deepEqual(resolveTenantClaimAuthority(enteredBizCtx, "24/7"), {
    effectiveOperatingHours: "Mon-Fri 8AM-5PM",
    allow247: false,
    allowSameDay: false,
  });

  // (2a) Renderer path through applyTenantContextToSections clears fallbackOperatingHours
  const appliedBiz = applyTenantContextToSections(
    stored247Sections,
    enteredBizCtx,
  );
  const appliedServicesBiz = appliedBiz.find((s) => s.section === "services");
  assert.equal(appliedServicesBiz?.config.fallbackOperatingHours, undefined);
  const bizItemsViaConfig = resolveServiceGridItems(
    enteredBizTenant,
    claimBearingServicesContent,
    { config: appliedServicesBiz?.config },
  );
  assert.equal(bizItemsViaConfig[0]?.label, "Emergency Drain Clearing");
  assert.ok(
    !/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(
      bizItemsViaConfig[0]?.description ?? "",
    ),
  );

  // (2b) Even if stale stored-"24/7" sections or fallbackOperatingHours are passed
  //      directly, entered business hours still win via resolveTenantClaimAuthority.
  const bizItemsViaSections = resolveServiceGridItems(
    enteredBizTenant,
    claimBearingServicesContent,
    stored247Sections,
  );
  assert.equal(bizItemsViaSections[0]?.label, "Emergency Drain Clearing");
  assert.ok(
    !/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(
      bizItemsViaSections[0]?.description ?? "",
    ),
  );

  const bizItemsViaStaleFallback = resolveServiceGridItems(
    enteredBizTenant,
    claimBearingServicesContent,
    { config: { fallbackOperatingHours: "24/7" }, fallbackOperatingHours: "24/7" },
  );
  assert.equal(bizItemsViaStaleFallback[0]?.label, "Emergency Drain Clearing");

  // (2c) Legacy stored placeholder ("24/7 Priority Support") + no entered hours
  //      must NOT authorize 24/7 in either resolveTenantClaimAuthority or ServiceGrid.
  const legacySections = makePageSections("24/7 Priority Support");
  assert.deepEqual(
    resolveTenantClaimAuthority(noEnteredCtx, "24/7 Priority Support"),
    {
      effectiveOperatingHours: null,
      allow247: false,
      allowSameDay: false,
    },
  );
  const legacyItems = resolveServiceGridItems(
    noEnteredHoursTenant,
    claimBearingServicesContent,
    legacySections,
  );
  assert.equal(legacyItems[0]?.label, "Emergency Drain Clearing");
  assert.ok(
    !/24\s*\/\s*7|day\s+and\s+night|same[- ]day/i.test(
      legacyItems[0]?.description ?? "",
    ),
  );
});

// ---------------------------------------------------------------------------
// PR #381 Copilot Review Fix Round 7 (5080234529):
// `generate-initial-site/index.ts` builds populated `tenantContext` and
// `existingBento` from the loaded `WaasTenant` (matching `generate-site-content.ts`
// / `_generate-variants.ts`) and passes them through `runGeminiEnhancement`
// into the tier2 sanitizer.
// ---------------------------------------------------------------------------
test("PR #381 R7 (5080234529): initial-site caller context matches generate-site-content and gates tier2 across nested hours, service area, trade, and entered bento values", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;

  // Tenant with nested entered business hours (`onboarding_data.operating_hours`)
  // overriding a stale lower-tier `brand_config.contact.operating_hours = "24/7"`
  // and secondary `usp` mentioning "24/7", service_area matching target_location,
  // trade "HVAC", and tenant-entered bento values on `brand_config.bento_emergency`.
  const nestedHoursTenant = {
    id: "tenant-r7-nested-hvac",
    slug: "austin-comfort-hvac",
    subdomain: "austin-comfort-hvac",
    domain: null,
    legal_name: "Austin Comfort HVAC LLC",
    primary_trade: "HVAC",
    target_industry: "HVAC",
    target_location: "Austin, TX",
    city: "Austin",
    state: "TX",
    usp: "24/7 fast comfort solutions for Austin homes",
    onboarding_data: {
      operating_hours: "Mon-Fri 9AM-6PM",
      service_area: "Austin, TX",
    },
    brand_config: {
      business_name: "Austin Comfort HVAC LLC",
      selected_template_slug: "modern",
      contact: {
        city: "Austin",
        state: "TX",
        phone: "512-555-0142",
        operating_hours: "24/7",
      },
      intake_profile: {
        services_offered: "AC Repair, Furnace Tune-Up, Duct Cleaning",
      },
      bento_emergency: {
        brands: ["Carrier", "Trane"],
        responseMinutes: 35,
        dispatchFee: 65,
      },
    },
  } as unknown as WaasTenant;

  // 1. Parity check: `buildInitialSiteTier2Context` exported from
  //    `generate-initial-site/index.ts` builds the exact same `tenantContext`
  //    and `existingBento` shape as `generate-site-content.ts`.
  const modernTemplate = getTemplate("modern");
  const modernTier1 = buildDeterministicVariants(
    buildProfile(nestedHoursTenant),
    "modern",
    extractTenantSectionContext(nestedHoursTenant),
  )[0];
  assert.ok(modernTier1, "modern Tier 1 variant should exist");

  // Also test a Tier 1 section array without `bento-emergency` so `tier1.sections`
  // cannot supply operatingHours or bento fields; all context must come from
  // the `WaasTenant` record wired by `generate-initial-site/index.ts`.
  const tier1WithoutBento = {
    ...modernTier1,
    sections: modernTier1.sections.filter(
      (s) => s.section !== "bento-emergency",
    ),
  };

  const initialNoBentoCtx = buildInitialSiteTier2Context(
    nestedHoursTenant,
    tier1WithoutBento.sections,
  );
  const initialModernCtx = buildInitialSiteTier2Context(
    nestedHoursTenant,
    modernTier1.sections,
  );
  const sharedCtx = extractTenantSectionContext(nestedHoursTenant);
  const sharedBento = extractExistingBentoConfig(nestedHoursTenant);
  const sharedModernBento = extractExistingBentoConfig(
    nestedHoursTenant,
    modernTier1.sections,
  );

  assert.deepEqual(initialNoBentoCtx.tenantContext, sharedCtx);
  assert.deepEqual(initialModernCtx.tenantContext, sharedCtx);
  assert.equal(initialNoBentoCtx.tenantContext.operatingHours, "Mon-Fri 9AM-6PM");
  assert.equal(initialNoBentoCtx.tenantContext.serviceArea, "Austin, TX");
  assert.equal(initialNoBentoCtx.tenantContext.claims247, false);
  assert.equal(initialNoBentoCtx.tenantContext.claimsSameDay, false);
  assert.deepEqual(initialNoBentoCtx.existingBento, sharedBento);
  assert.deepEqual(initialModernCtx.existingBento, sharedModernBento);
  assert.deepEqual(initialNoBentoCtx.existingBento?.brands, [
    "Carrier",
    "Trane",
  ]);
  assert.equal(initialNoBentoCtx.existingBento?.responseMinutes, 35);
  assert.equal(initialNoBentoCtx.existingBento?.dispatchFee, 65);
  assert.deepEqual(
    resolveTenantClaimAuthority(
      initialNoBentoCtx.tenantContext,
      initialNoBentoCtx.existingBento?.operatingHours,
    ),
    resolveTenantClaimAuthority(sharedCtx, sharedBento?.operatingHours),
  );

  // Nested contact/intake_profile hours & SEO-only keywords & stored 24/7 fallback parity
  const intakeHoursTenant = {
    ...nestedHoursTenant,
    onboarding_data: undefined,
    brand_config: {
      business_name: "Intake Hours Electric",
      intake_profile: { business_hours: "Mon-Sat 7AM-7PM" },
      seo: {
        key_phrases: ["24/7 emergency electrician", "same-day repair"],
        target_keywords: ["24 hour electrician"],
      },
    },
  } as unknown as WaasTenant;
  assert.deepEqual(
    buildInitialSiteTier2Context(intakeHoursTenant, tier1WithoutBento.sections)
      .tenantContext,
    extractTenantSectionContext(intakeHoursTenant),
  );
  assert.equal(
    buildInitialSiteTier2Context(intakeHoursTenant, tier1WithoutBento.sections)
      .tenantContext.operatingHours,
    "Mon-Sat 7AM-7PM",
  );
  assert.equal(
    buildInitialSiteTier2Context(intakeHoursTenant, tier1WithoutBento.sections)
      .tenantContext.claims247,
    false,
  );

  const stored247NoEnteredHoursTenant = {
    id: "tenant-r7-stored-247",
    slug: "stored-247-hvac",
    legal_name: "Stored 24/7 HVAC",
    primary_trade: "HVAC",
    target_location: "Austin, TX",
    usp: "Reliable HVAC technicians",
    brand_config: {
      business_name: "Stored 24/7 HVAC",
      bento_emergency: {
        operatingHours: "24/7",
        brands: ["Lennox"],
      },
    },
  } as unknown as WaasTenant;
  const stored247Ctx = buildInitialSiteTier2Context(
    stored247NoEnteredHoursTenant,
    tier1WithoutBento.sections,
  );
  assert.deepEqual(
    resolveTenantClaimAuthority(
      stored247Ctx.tenantContext,
      stored247Ctx.existingBento?.operatingHours,
    ),
    {
      effectiveOperatingHours: "24/7",
      allow247: true,
      allowSameDay: false,
    },
  );

  // 2. Full `runGeminiEnhancement` with the exact 7-arg call `index.ts` makes:
  //    (a) Tier 1 without `bento-emergency`: without wired `tenantContext`,
  //        profile-only reconstruction lacks nested `operating_hours` and falls
  //        back to `usp` ("24/7 fast comfort solutions"), leaking 24/7 claims.
  //        With the wired `tenantContext`, nested `Mon-Fri 9AM-6PM` wins and
  //        all 24/7 & same-day claims are gated.
  const makeTier2FakeDb = (base: typeof modernTier1, templateSlug: string) => {
    const state = {
      variantRow: {
        id: `var-r7-${templateSlug}`,
        tenant_id: nestedHoursTenant.id,
        variant_index: base.variantIndex,
        status: "selected",
        template_slug: base.templateSlug,
        sections_json: base.sections,
        variant_label: base.variantLabel,
        variant_rationale: base.variantRationale,
        generation_notes: "tier1_deterministic",
        updated_at: "2026-12-28T00:00:00.000Z",
      } as Record<string, unknown>,
      configRow: {
        id: `cfg-r7-${templateSlug}`,
        tenant_id: nestedHoursTenant.id,
        template_id: `tpl-${templateSlug}`,
        client_selected_template_slug: templateSlug,
        active_sections_json: base.sections,
        updated_at: "2026-12-28T00:00:00.000Z",
      } as Record<string, unknown>,
    };

    const makeChain = (
      onExec: (
        filters: Array<{ col: string; val: unknown; isNull?: boolean }>,
      ) => Promise<{ data: unknown; error: { message: string } | null }>,
    ) => {
      const filters: Array<{ col: string; val: unknown; isNull?: boolean }> = [];
      const chain = {
        eq(col: string, val: unknown) {
          filters.push({ col, val });
          return chain;
        },
        is(col: string, val: unknown) {
          filters.push({ col, val, isNull: true });
          return chain;
        },
        async maybeSingle() {
          return onExec(filters);
        },
        async select() {
          return onExec(filters);
        },
        then(
          resolve: (v: unknown) => unknown,
          reject?: (e: unknown) => unknown,
        ) {
          return onExec(filters).then(resolve, reject);
        },
      };
      return chain;
    };

    const matches = (
      row: Record<string, unknown>,
      filters: Array<{ col: string; val: unknown; isNull?: boolean }>,
    ) =>
      filters.every((f) =>
        f.isNull
          ? row[f.col] === null || row[f.col] === undefined
          : row[f.col] === f.val,
      );

    const client: SiteTemplateDbClient = {
      from(table: string) {
        if (table === "tenant_site_variants") {
          return {
            select() {
              return makeChain(async (filters) => ({
                data: matches(state.variantRow, filters)
                  ? { ...state.variantRow }
                  : null,
                error: null,
              }));
            },
            update(patch: Record<string, unknown>) {
              return makeChain(async (filters) => {
                if (!matches(state.variantRow, filters)) {
                  return { data: [], error: null };
                }
                Object.assign(state.variantRow, patch);
                return { data: [{ id: state.variantRow.id }], error: null };
              });
            },
          };
        }
        if (table === "tenant_site_config") {
          return {
            select() {
              return makeChain(async (filters) => ({
                data: matches(state.configRow, filters)
                  ? { ...state.configRow }
                  : null,
                error: null,
              }));
            },
            update(patch: Record<string, unknown>) {
              return makeChain(async (filters) => {
                if (!matches(state.configRow, filters)) {
                  return { data: [], error: null };
                }
                Object.assign(state.configRow, patch);
                return { data: [{ id: state.configRow.id }], error: null };
              });
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    return { client, state };
  };

  try {
    process.env.GEMINI_API_KEY = "test-r7-key";
    const initialProfile = buildInitialSiteProfile(nestedHoursTenant);
    let capturedModernPrompt = "";

    const rawModernAiSections = [
      {
        section: "hero",
        enabled: true,
        order: 1,
        config: { variant: "centered" },
        content: {
          eyebrow: "24/7 HVAC Experts",
          headline: "24/7 Same-Day Heating & Cooling in Austin",
          subheadline: "Available day and night for same-day AC repair.",
          primaryCtaLabel: "Call Now — Available 24/7",
        },
      },
      {
        section: "services",
        enabled: true,
        order: 2,
        config: { columns: 3, fallbackOperatingHours: "24/7" },
        content: {
          headline: "24/7 HVAC Services",
          items: [
            {
              title: "24/7 Emergency AC Repair",
              description: "Same-day repair available any time.",
            },
          ],
        },
      },
      {
        section: "booking",
        enabled: true,
        order: 3,
        config: { urgencyLabel: true },
        content: {
          headline: "Book 24/7 HVAC Service",
          primaryCtaLabel: "Book Now — Available 24/7",
        },
      },
    ];

    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        contents?: Array<{ parts?: Array<{ text?: string }> }>;
      };
      capturedModernPrompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      variantLabel: "24/7 Same-Day HVAC Comfort",
                      variantRationale:
                        "Round-the-clock same-day HVAC dispatch in Austin.",
                      sections: rawModernAiSections,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const modernDb = makeTier2FakeDb(tier1WithoutBento, "modern");

    // Negative control: without the wired `tenantContext`, `profile`-only
    // reconstruction cannot see nested `onboarding_data.operating_hours` and
    // falls back to `usp` ("24/7 fast comfort solutions"), leaking 24/7 copy.
    const ungatedWithoutTenantCtx = sanitizeTier2Sections(rawModernAiSections, {
      profile: initialProfile,
      tier1Sections: tier1WithoutBento.sections,
    });
    const leakedHero = ungatedWithoutTenantCtx.find(
      (s) => s.section === "hero",
    );
    assert.match(
      heroContent(leakedHero)?.headline ?? "",
      /24\/7/,
      "Control: without wired tenantContext, profile-only fallback cannot see nested business hours",
    );

    await runGeminiEnhancement(
      nestedHoursTenant.id,
      tier1WithoutBento,
      initialProfile,
      modernTemplate,
      modernDb.client,
      initialNoBentoCtx.tenantContext,
      initialNoBentoCtx.existingBento,
    );

    assert.equal(modernDb.state.configRow.ai_enhancement_status, "completed");
    assert.match(capturedModernPrompt, /Operating hours: Mon-Fri 9AM-6PM/);
    assert.match(capturedModernPrompt, /Trade: HVAC/);
    assert.match(capturedModernPrompt, /Service area: Austin, TX/);
    assert.match(capturedModernPrompt, /Do NOT claim 24\/7/i);
    assert.match(capturedModernPrompt, /Do NOT claim same-day/i);

    const persistedModern = modernDb.state.configRow
      .active_sections_json as SectionConfig[];
    for (const text of collectAllStrings(persistedModern.map((s) => s.content))) {
      assert.ok(
        !/24\s*\/\s*7|24\s*hours?|day\s+and\s+night|any\s*time|same[- ]day/i.test(
          text,
        ),
        `Modern Tier 2 copy with wired nested hours must not leak 24/7 or same-day, got: "${text}"`,
      );
    }
    assert.equal(
      persistedModern.find((s) => s.section === "services")?.config
        .fallbackOperatingHours,
      undefined,
    );
    assert.equal(
      persistedModern.find((s) => s.section === "booking")?.config.urgencyLabel,
      false,
    );
    assert.ok(
      !/24\s*\/\s*7|same[- ]day/i.test(
        String(modernDb.state.variantRow.variant_label),
      ),
    );
    assert.ok(
      !/round[- ]the[- ]clock|same[- ]day/i.test(
        String(modernDb.state.variantRow.variant_rationale),
      ),
    );

    //    (b) Emergency template with entered bento values on `tenant`:
    //        proves tenant-entered `brands`, `responseMinutes`, `dispatchFee`
    //        survive Tier 2 even when Tier 1 didn't carry them, AI-hallucinated
    //        bento values are rejected, nested entered hours & serviceArea win,
    //        and `services.config.fallbackOperatingHours` is cleared.
    const emergencyTemplate = getTemplate("emergency");
    const emergencyTier1 = buildDeterministicVariants(
      buildProfile(nestedHoursTenant),
      "emergency",
      sharedCtx,
    )[0];
    assert.ok(emergencyTier1, "emergency Tier 1 variant should exist");

    // Strip bento numeric/brand fields from tier1 to simulate fresh buildTier1Variant
    // that only populates hours/serviceArea on bento-emergency.
    const tier1WithoutBentoFields = {
      ...emergencyTier1,
      sections: emergencyTier1.sections.map((s) =>
        s.section === "bento-emergency"
          ? {
              ...s,
              config: {
                operatingHours: "Mon-Fri 9AM-6PM",
                serviceArea: "Serving Austin, TX",
              },
            }
          : s,
      ),
    };

    const initialEmergencyCtx = buildInitialSiteTier2Context(
      nestedHoursTenant,
      tier1WithoutBentoFields.sections,
    );

    const rawEmergencyAiSections = [
      ...rawModernAiSections,
      {
        section: "bento-emergency",
        enabled: true,
        order: 4,
        config: {
          visualDirection: "calm",
          operatingHours: "24/7",
          serviceArea: "Nationwide",
          responseMinutes: 15,
          dispatchFee: 129,
          brands: ["FakeBrandA", "FakeBrandB"],
        },
        content: {
          eyebrow: "24/7 Dispatch",
          headline: "Same-Day Emergency HVAC",
        },
      },
    ];

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      variantLabel: "24/7 HVAC Dispatch",
                      variantRationale: "Available 24/7 for same-day repairs.",
                      sections: rawEmergencyAiSections,
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as typeof fetch;

    const emergencyDb = makeTier2FakeDb(tier1WithoutBentoFields, "emergency");
    await runGeminiEnhancement(
      nestedHoursTenant.id,
      tier1WithoutBentoFields,
      initialProfile,
      emergencyTemplate,
      emergencyDb.client,
      initialEmergencyCtx.tenantContext,
      initialEmergencyCtx.existingBento,
    );

    assert.equal(emergencyDb.state.configRow.ai_enhancement_status, "completed");
    const persistedEmergency = emergencyDb.state.configRow
      .active_sections_json as SectionConfig[];
    const persistedBento = persistedEmergency.find(
      (s) => s.section === "bento-emergency",
    );
    assert.deepEqual(persistedBento?.config.brands, ["Carrier", "Trane"]);
    assert.equal(persistedBento?.config.responseMinutes, 35);
    assert.equal(persistedBento?.config.dispatchFee, 65);
    assert.equal(persistedBento?.config.operatingHours, "Mon-Fri 9AM-6PM");
    assert.equal(persistedBento?.config.serviceArea, "Austin, TX");
    assert.equal(persistedBento?.config.visualDirection, "calm");
    assert.equal(
      persistedEmergency.find((s) => s.section === "services")?.config
        .fallbackOperatingHours,
      undefined,
      "Entered nested hours on wired tenantContext must clear services.config.fallbackOperatingHours",
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey !== undefined) {
      process.env.GEMINI_API_KEY = prevKey;
    } else {
      delete process.env.GEMINI_API_KEY;
    }
  }
});

// ---------------------------------------------------------------------------
// 25. PR #381 R8 (5080907995): Claim sanitizer preserves negated copy
//     byte-identical while neutralizing affirmative assertions in the same
//     section and across every shared helper.
// ---------------------------------------------------------------------------

test("PR #381 R8 (5080907995): negated availability copy survives byte-identical while affirmative claims in the same section are neutralized", () => {
  const negated247Copies = [
    "We do not offer 24/7 service.",
    "Our shop does not offer 24/7 emergency dispatch.",
    "Emergency 24/7 service is not available.",
    "We are not available 24/7.",
    "No 24/7 service — call during business hours.",
    "We never offer 24/7 or day and night coverage.",
    "Our crew isn't available 24/7.",
    "We aren't open 24 hours.",
    "We don't offer 24/7 dispatch.",
    "We don\u2019t provide 24-hour coverage.",
    "We are closed 24/7 on major holidays.",
    "24/7 dispatch is closed overnight.",
    "  We do not offer 24/7 service.  ",
  ];

  for (const sample of negated247Copies) {
    assert.strictEqual(
      neutralizeUngated247Text(sample, "body"),
      sample,
      `body sanitizer must preserve negated copy byte-identical: ${sample}`,
    );
    assert.strictEqual(
      neutralizeUngated247Text(sample, "heading"),
      sample,
      `heading sanitizer must preserve negated copy byte-identical: ${sample}`,
    );
    assert.strictEqual(
      neutralizeUngated247Text(sample, "cta"),
      sample,
      `cta sanitizer must preserve negated copy byte-identical: ${sample}`,
    );
    assert.strictEqual(
      gateVariantMetadataText(sample, "body", false, false),
      sample,
      `gateVariantMetadataText must preserve negated copy byte-identical: ${sample}`,
    );
    assert.equal(
      isRoundTheClockHoursOrClaim(sample),
      false,
      `negated copy must never unlock isRoundTheClockHoursOrClaim: ${sample}`,
    );
  }

  const negatedSameDayCopies = [
    "We do not offer same-day service.",
    "Same-day repairs are not available.",
    "No same-day appointments on weekends.",
    "We never guarantee same-day resolution.",
    "Same-Day Resolution Is Not Offered",
  ];
  for (const sample of negatedSameDayCopies) {
    assert.strictEqual(
      neutralizeUngatedSameDayText(sample),
      sample,
      `same-day sanitizer must preserve negated copy byte-identical: ${sample}`,
    );
    assert.strictEqual(
      neutralizeUngatedSameDayStepTitle(sample),
      sample,
      `same-day step sanitizer must preserve negated copy byte-identical: ${sample}`,
    );
    assert.equal(
      isSameDayClaim(sample),
      false,
      `negated same-day copy must never unlock isSameDayClaim: ${sample}`,
    );
  }

  // Mixed sentences: negated clause stays byte-identical while separate
  // affirmative clause in the same string is neutralized.
  assert.strictEqual(
    neutralizeUngated247Text(
      "We do not offer 24/7 service. Reach us any time for quotes.",
      "body",
    ),
    "We do not offer 24/7 service. Contact us for urgent help for quotes.",
  );
  assert.strictEqual(
    neutralizeUngated247Text(
      "Closed Sundays, but available 24/7 Mon-Fri.",
      "body",
    ),
    "Closed Sundays, but available during business hours Mon-Fri.",
  );
  assert.strictEqual(
    neutralizeUngated247Text("No hidden fees — Available 24/7", "cta"),
    "No hidden fees",
  );

  // Mixed section: negated copy AND affirmative claims in the SAME sections
  const bizTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM",
  });
  const bizCtx = extractTenantSectionContext(bizTenant);

  const mixedSections: SectionConfig[] = [
    {
      section: "hero",
      enabled: true,
      order: 1,
      config: { variant: "emergency" },
      content: {
        eyebrow: "24/7 Plumbing — Gurnee, IL",
        headline: "We do not offer 24/7 service",
        subheadline:
          "Our office does not offer 24/7 dispatch, and same-day repairs are not available.",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "faq",
      enabled: true,
      order: 2,
      config: {},
      content: {
        items: [
          {
            question: "Do you offer 24/7 emergency service?",
            answer:
              "No, we do not offer 24/7 service. We are open Mon-Fri 8AM-5PM.",
          },
          {
            question: "Why don't you offer 24/7 service?",
            answer: "We focus on scheduled weekday care and are closed overnight.",
          },
          {
            question: "Do you offer 24/7 emergency service?",
            answer:
              "Yes — Final Check Plumbing LLC responds to emergency calls day and night.",
          },
        ],
      },
    },
    {
      section: "how-it-works",
      enabled: true,
      order: 3,
      config: {},
      content: {
        steps: [
          {
            title: "No Same-Day Resolve",
            description: "We do not offer same-day service on standard calls.",
          },
          {
            title: "Same-Day Resolve",
            description: "Same-day repair for every call.",
          },
        ],
      },
    },
  ];

  const gated = applyTenantContextToSections(mixedSections, bizCtx);
  const hero = heroContent(gated.find((s) => s.section === "hero"));
  assert.strictEqual(hero?.eyebrow, "Plumbing — Gurnee, IL");
  assert.strictEqual(hero?.headline, "We do not offer 24/7 service");
  assert.strictEqual(
    hero?.subheadline,
    "Our office does not offer 24/7 dispatch, and same-day repairs are not available.",
  );
  assert.strictEqual(hero?.primaryCtaLabel, "Book Now");

  const faq = faqContent(gated.find((s) => s.section === "faq"));
  assert.strictEqual(
    faq?.items?.[0]?.question,
    "Do you offer 24/7 emergency service?",
  );
  assert.strictEqual(
    faq?.items?.[0]?.answer,
    "No, we do not offer 24/7 service. We are open Mon-Fri 8AM-5PM.",
  );
  assert.strictEqual(
    faq?.items?.[1]?.question,
    "Why don't you offer 24/7 service?",
  );
  assert.strictEqual(
    faq?.items?.[1]?.answer,
    "We focus on scheduled weekday care and are closed overnight.",
  );
  assert.strictEqual(faq?.items?.[2]?.question, "Do you handle emergencies?");
  assert.strictEqual(
    faq?.items?.[2]?.answer,
    "Call us and we'll help as quickly as we can during our business hours.",
  );

  const how = howItWorksContent(gated.find((s) => s.section === "how-it-works"));
  assert.strictEqual(how?.steps?.[0]?.title, "No Same-Day Resolve");
  assert.strictEqual(
    how?.steps?.[0]?.description,
    "We do not offer same-day service on standard calls.",
  );
  assert.strictEqual(how?.steps?.[1]?.title, "We Resolve It");
  assert.strictEqual(how?.steps?.[1]?.description, "Prompt repair for every call.");

  // ServiceGrid shares the same negation guard
  const gridItems = resolveServiceGridItems(
    bizTenant as unknown as ResolvedTenant,
    {
      items: [
        {
          title: "Scheduled Plumbing",
          description: "We do not offer 24/7 service or same-day dispatch.",
        },
        {
          title: "24/7 Emergency Plumbing",
          description: "Available day and night for same-day drain clearing.",
        },
      ],
    },
  );
  assert.strictEqual(gridItems[0]?.label, "Scheduled Plumbing");
  assert.strictEqual(
    gridItems[0]?.description,
    "We do not offer 24/7 service or same-day dispatch.",
  );
  assert.strictEqual(gridItems[1]?.label, "Emergency Plumbing");
  assert.ok(
    !/day\s+and\s+night|same[- ]day/i.test(gridItems[1]?.description ?? ""),
    `Affirmative ServiceGrid item must still be neutralized: ${gridItems[1]?.description ?? ""}`,
  );
});

// ---------------------------------------------------------------------------
// 26. PR #381 R8 (5080908034): Tier 1 variant for a business-hours tenant is
//     gated through applyTenantContextToSections BEFORE persistence.
// ---------------------------------------------------------------------------

test("PR #381 R8 (5080908034): buildTier1Variant + persistTier1Variant for a business-hours tenant persists without 24/7 or same-day assertions", async () => {
  const bizTenant = {
    ...makeFinalCheckPlumber({
      operatingHours: null,
      usp: "Dependable weekday plumbing across Lake County",
    }),
    onboarding_data: {
      operating_hours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      service_area: "Gurnee and surrounding Lake County",
    },
    brand_config: {
      ...makeFinalCheckPlumber().brand_config,
      contact: {
        ...makeFinalCheckPlumber().brand_config.contact,
        operating_hours: "24/7",
      },
    },
  } as unknown as WaasTenant;

  const emergencyTemplate = getTemplate("emergency");
  const tier1 = buildTier1Variant(bizTenant, emergencyTemplate);

  const persisted: {
    variantRow: Record<string, unknown> | null;
    configRow: Record<string, unknown> | null;
  } = { variantRow: null, configRow: null };

  const fakeClient: SiteTemplateDbClient = {
    from(table: string) {
      if (table === "tenant_site_variants") {
        return {
          async upsert(payload: Record<string, unknown>) {
            persisted.variantRow = payload;
            return { error: null };
          },
        };
      }
      if (table === "site_templates") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: { id: "tpl-emergency", slug: "emergency" },
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "tenant_site_config") {
        return {
          async upsert(payload: Record<string, unknown>) {
            persisted.configRow = payload;
            return { error: null };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  await persistTier1Variant(bizTenant.id, tier1, fakeClient);

  const variantSections = persisted.variantRow?.sections_json as SectionConfig[];
  const activeSections = persisted.configRow
    ?.active_sections_json as SectionConfig[];
  assert.ok(Array.isArray(variantSections) && variantSections.length > 0);
  assert.deepEqual(activeSections, variantSections);

  const forbidden =
    /\b(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|open\s+24\b|day\s+and\s+night|day\s+or\s+night|any\s*time|same[- ]day)\b/i;

  for (const section of activeSections) {
    const sectionStrings = collectAllStrings([
      section.content ?? {},
      section.config ?? {},
    ]);
    for (const text of sectionStrings) {
      assert.ok(
        !forbidden.test(text) &&
          !isRoundTheClockHoursOrClaim(text) &&
          !isSameDayClaim(text),
        `Tier 1 persisted section "${section.section}" leaked ungated claim: ${text}`,
      );
    }
  }

  assert.equal(
    activeSections.find((s) => s.section === "trust")?.config.urgencyBadge,
    false,
  );
  assert.equal(
    activeSections.find((s) => s.section === "booking")?.config.urgencyLabel,
    false,
  );
  assert.equal(
    activeSections.find((s) => s.section === "bento-emergency")?.config
      .operatingHours,
    "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
  );
  assert.equal(
    activeSections.find((s) => s.section === "bento-emergency")?.config
      .serviceArea,
    "Gurnee and surrounding Lake County",
  );

  // FAQ entry still exists as a neutral question (no 24/7 or same-day claim;
  // do not pin any exact neutral phrasing).
  const faqItems = faqContent(
    activeSections.find((s) => s.section === "faq"),
  )?.items;
  assert.ok(
    Array.isArray(faqItems) && faqItems.length > 0,
    "Tier 1 persisted FAQ section should contain at least one FAQ entry",
  );
  const firstFaqQuestion = faqItems[0]?.question?.trim() ?? "";
  assert.ok(
    firstFaqQuestion.length > 0 && firstFaqQuestion.endsWith("?"),
    `Tier 1 persisted FAQ entry should still exist as a question, got: ${JSON.stringify(firstFaqQuestion)}`,
  );
  assert.ok(
    !forbidden.test(firstFaqQuestion) &&
      !isRoundTheClockHoursOrClaim(firstFaqQuestion) &&
      !isSameDayClaim(firstFaqQuestion),
    `Tier 1 persisted FAQ question must not assert 24/7 or same-day: ${firstFaqQuestion}`,
  );

  // Process steps still exist without any same-day or 24/7 claim (do not pin
  // any exact neutral step phrasing).
  const howSteps = howItWorksContent(
    activeSections.find((s) => s.section === "how-it-works"),
  )?.steps;
  assert.ok(
    Array.isArray(howSteps) && howSteps.length > 0,
    "Tier 1 persisted how-it-works section should contain process steps",
  );
  for (const step of howSteps) {
    assert.ok(
      typeof step.title === "string" && step.title.trim().length > 0,
      "Tier 1 persisted process step should have a non-empty title",
    );
    assert.ok(
      !forbidden.test(step.title) &&
        !isRoundTheClockHoursOrClaim(step.title) &&
        !isSameDayClaim(step.title),
      `Tier 1 persisted process step leaked ungated claim: ${step.title}`,
    );
  }

  // Control: 24/7 tenant keeps 24/7 assertions in Tier 1 while ungated same-day stays neutral
  const roundClockTenant = makeFinalCheckPlumber({ operatingHours: "24/7" });
  const tier1RoundClock = buildTier1Variant(roundClockTenant, emergencyTemplate);
  assert.equal(
    tier1RoundClock.sections.find((s) => s.section === "trust")?.config
      .urgencyBadge,
    true,
  );
  assert.equal(
    tier1RoundClock.sections.find((s) => s.section === "booking")?.config
      .urgencyLabel,
    true,
  );
  assert.equal(
    tier1RoundClock.sections.find((s) => s.section === "bento-emergency")
      ?.config.operatingHours,
    "24/7",
  );
  const roundClockStrings = collectAllStrings(
    tier1RoundClock.sections.map((s) => s.content ?? {}),
  );
  assert.ok(
    roundClockStrings.some((text) => isRoundTheClockHoursOrClaim(text)),
    "24/7 tenant Tier 1 variant should preserve 24/7 assertions in section content",
  );
  const roundClockHowSteps = howItWorksContent(
    tier1RoundClock.sections.find((s) => s.section === "how-it-works"),
  )?.steps;
  assert.ok(
    Array.isArray(roundClockHowSteps) && roundClockHowSteps.length > 0,
    "24/7 tenant Tier 1 how-it-works section should contain process steps",
  );
  for (const step of roundClockHowSteps) {
    assert.ok(
      !isSameDayClaim(step.title) && !/\bsame[- ]day\b/i.test(step.title),
      `24/7 tenant Tier 1 process step must keep ungated same-day neutral: ${step.title}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 27. PR #381 R8 (5080908068): Conservative no-context fallback — omitting
//     tenantContext never unlocks claims from stored "24/7" bento hours, while
//     supplying tenantContext preserves Rounds 5-7 fallback & precedence.
// ---------------------------------------------------------------------------

test("PR #381 R8 (5080908068): resolveSections without tenantContext does not unlock claims from stored '24/7', while with tenantContext still does", () => {
  // Direct helper checks: undefined / null context is always conservative
  assert.deepEqual(resolveTenantClaimAuthority(undefined, "24/7"), {
    effectiveOperatingHours: null,
    allow247: false,
    allowSameDay: false,
  });
  assert.deepEqual(resolveTenantClaimAuthority(null, "24/7 Same-Day Service"), {
    effectiveOperatingHours: null,
    allow247: false,
    allowSameDay: false,
  });
  assert.equal(tenantClaims247(undefined, "24/7"), false);
  assert.equal(tenantClaimsSameDay(undefined, "24/7 Same-Day Service"), false);

  const emergencyTemplate = getTemplate("emergency");
  const stored247Overrides: SectionConfig[] = [
    {
      section: "bento-emergency",
      enabled: true,
      order: 1,
      config: { operatingHours: "24/7" },
    },
    {
      section: "hero",
      enabled: true,
      order: 2,
      config: { variant: "emergency" },
      content: {
        eyebrow: "24/7 Plumbing — Gurnee, IL",
        headline: "24/7 Emergency Plumbing",
        subheadline: "Reach us any time — we respond fast.",
        primaryCtaLabel: "Book Now — Available 24/7",
      },
    },
    {
      section: "trust",
      enabled: true,
      order: 3,
      config: { variant: "full-width", urgencyBadge: true },
    },
    {
      section: "services",
      enabled: true,
      order: 4,
      config: { columns: 2, showIcons: true },
    },
    {
      section: "booking",
      enabled: true,
      order: 5,
      config: { variant: "modal-trigger", urgencyLabel: true },
      content: { primaryCtaLabel: "Book Now — Available 24/7" },
    },
    {
      section: "faq",
      enabled: true,
      order: 6,
      config: {},
      content: {
        items: [
          {
            question: "Do you offer 24/7 emergency service?",
            answer: "Yes — we respond day and night.",
          },
        ],
      },
    },
    {
      section: "how-it-works",
      enabled: true,
      order: 7,
      config: {},
      content: {
        steps: [
          { title: "Same-Day Resolve", description: "Same-day repair." },
        ],
      },
    },
  ];

  // 1. resolveSections WITHOUT tenantContext (e.g. sitemap route) -> conservative neutral copy
  const resolvedNoCtx = resolveSections(
    emergencyTemplate.default_layout_json,
    stored247Overrides,
  );
  const noCtxHero = heroContent(
    resolvedNoCtx.find((s) => s.section === "hero"),
  );
  assert.strictEqual(noCtxHero?.eyebrow, "Plumbing — Gurnee, IL");
  assert.strictEqual(noCtxHero?.headline, "Emergency Plumbing");
  assert.strictEqual(noCtxHero?.primaryCtaLabel, "Book Now");
  assert.ok(!/any\s*time|24\s*\/\s*7/i.test(noCtxHero?.subheadline ?? ""));
  assert.equal(
    resolvedNoCtx.find((s) => s.section === "trust")?.config.urgencyBadge,
    false,
  );
  assert.equal(
    resolvedNoCtx.find((s) => s.section === "booking")?.config.urgencyLabel,
    false,
  );
  assert.equal(
    bookingContent(resolvedNoCtx.find((s) => s.section === "booking"))
      ?.primaryCtaLabel,
    "Book Now",
  );
  assert.equal(
    faqContent(resolvedNoCtx.find((s) => s.section === "faq"))?.items?.[0]
      ?.question,
    "Do you handle emergencies?",
  );
  assert.equal(
    howItWorksContent(resolvedNoCtx.find((s) => s.section === "how-it-works"))
      ?.steps?.[0]?.title,
    "We Resolve It",
  );
  assert.equal(
    resolvedNoCtx.find((s) => s.section === "services")?.config
      .fallbackOperatingHours,
    undefined,
    "No-context resolveSections must not propagate fallbackOperatingHours onto services config",
  );

  // 2. Exact same call WITH tenantContext supplied (blank entered hours) -> stored "24/7" STILL unlocks 24/7
  const blankCtx = extractTenantSectionContext(
    makeFinalCheckPlumber({ operatingHours: null }),
  );
  const resolvedWithCtx = resolveSections(
    emergencyTemplate.default_layout_json,
    stored247Overrides,
    blankCtx,
  );
  const withCtxHero = heroContent(
    resolvedWithCtx.find((s) => s.section === "hero"),
  );
  assert.strictEqual(withCtxHero?.eyebrow, "24/7 Plumbing — Gurnee, IL");
  assert.strictEqual(withCtxHero?.headline, "24/7 Emergency Plumbing");
  assert.strictEqual(withCtxHero?.primaryCtaLabel, "Book Now — Available 24/7");
  assert.equal(
    resolvedWithCtx.find((s) => s.section === "trust")?.config.urgencyBadge,
    true,
  );
  assert.equal(
    resolvedWithCtx.find((s) => s.section === "booking")?.config.urgencyLabel,
    true,
  );
  assert.equal(
    faqContent(resolvedWithCtx.find((s) => s.section === "faq"))?.items?.[0]
      ?.question,
    "Do you offer 24/7 emergency service?",
  );
  assert.equal(
    resolvedWithCtx.find((s) => s.section === "services")?.config
      .fallbackOperatingHours,
    "24/7",
  );

  // 3. Exact same call WITH business-hours tenantContext -> entered hours still win over stored "24/7"
  const bizCtx = extractTenantSectionContext(
    makeFinalCheckPlumber({ operatingHours: "Mon-Fri 8AM-5PM" }),
  );
  const resolvedBizCtx = resolveSections(
    emergencyTemplate.default_layout_json,
    stored247Overrides,
    bizCtx,
  );
  assert.equal(
    resolvedBizCtx.find((s) => s.section === "bento-emergency")?.config
      .operatingHours,
    "Mon-Fri 8AM-5PM",
  );
  assert.equal(
    resolvedBizCtx.find((s) => s.section === "trust")?.config.urgencyBadge,
    false,
  );
  assert.equal(
    resolvedBizCtx.find((s) => s.section === "services")?.config
      .fallbackOperatingHours,
    undefined,
  );
});

// ---------------------------------------------------------------------------
// 28. PR #381 R9 (5081035528): Tier 1 variantLabel and variantRationale are
//     claim-gated for business-hours tenants on the emergency ("24/7 Response")
//     template, preserved as built for genuine 24/7 tenants, without renaming
//     the template catalog display name.
// ---------------------------------------------------------------------------

test("PR #381 R9 (5081035528): Tier 1 emergency variant persists gated variantLabel/variantRationale for business-hours tenant and keeps them for genuine 24/7 tenant", async () => {
  const emergencyTemplate = getTemplate("emergency");
  assert.equal(emergencyTemplate.name, "24/7 Response");

  const makePersistStub = () => {
    const persisted: {
      variantRow: Record<string, unknown> | null;
      configRow: Record<string, unknown> | null;
    } = { variantRow: null, configRow: null };

    const client: SiteTemplateDbClient = {
      from(table: string) {
        if (table === "tenant_site_variants") {
          return {
            async upsert(payload: Record<string, unknown>) {
              persisted.variantRow = payload;
              return { error: null };
            },
          };
        }
        if (table === "site_templates") {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      return {
                        data: { id: "tpl-emergency", slug: "emergency" },
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === "tenant_site_config") {
          return {
            async upsert(payload: Record<string, unknown>) {
              persisted.configRow = payload;
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    return { client, persisted };
  };

  const forbidden =
    /\b(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|open\s+24\b|day\s+and\s+night|day\s+or\s+night|any\s*time|same[- ]day)\b/i;

  // 1. Business-hours tenant on emergency template: variantLabel & variantRationale carry no 24/7 assertion
  const bizTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
    usp: "Dependable weekday plumbing across Lake County",
  });
  const bizTier1 = buildTier1Variant(bizTenant, emergencyTemplate);
  const bizDb = makePersistStub();
  await persistTier1Variant(bizTenant.id, bizTier1, bizDb.client);

  const bizLabel = String(bizDb.persisted.variantRow?.variant_label ?? "");
  const bizRationale = String(
    bizDb.persisted.variantRow?.variant_rationale ?? "",
  );
  assert.equal(bizLabel, bizTier1.variantLabel);
  assert.equal(bizRationale, bizTier1.variantRationale);
  assert.ok(bizLabel.length > 0, "Expected non-empty gated variantLabel");
  assert.ok(
    bizRationale.length > 0,
    "Expected non-empty gated variantRationale",
  );
  assert.ok(
    !forbidden.test(bizLabel) &&
      !isRoundTheClockHoursOrClaim(bizLabel) &&
      !isSameDayClaim(bizLabel),
    `Business-hours Tier 1 variantLabel leaked ungated claim: ${bizLabel}`,
  );
  assert.ok(
    !forbidden.test(bizRationale) &&
      !isRoundTheClockHoursOrClaim(bizRationale) &&
      !isSameDayClaim(bizRationale),
    `Business-hours Tier 1 variantRationale leaked ungated claim: ${bizRationale}`,
  );

  // Template catalog display name must NOT be renamed or mutated
  assert.equal(emergencyTemplate.name, "24/7 Response");
  assert.equal(getTemplate("emergency").name, "24/7 Response");

  // 2. Genuine 24/7 tenant on emergency template: variantLabel & variantRationale stay as built
  const tenant247 = makeFinalCheckPlumber({ operatingHours: "24/7" });
  const tier1247 = buildTier1Variant(tenant247, emergencyTemplate);
  const db247 = makePersistStub();
  await persistTier1Variant(tenant247.id, tier1247, db247.client);

  const label247 = String(db247.persisted.variantRow?.variant_label ?? "");
  const rationale247 = String(
    db247.persisted.variantRow?.variant_rationale ?? "",
  );
  assert.equal(label247, "24/7 Response — Plumbing");
  assert.equal(label247, tier1247.variantLabel);
  assert.match(rationale247, /using the "24\/7 Response" template/);
  assert.equal(rationale247, tier1247.variantRationale);

  // 3. Stored bento operatingHours "24/7" with no entered hours unlocks 24/7 metadata via shared derivation
  const stored247Tenant = {
    ...makeFinalCheckPlumber({ operatingHours: null }),
    brand_config: {
      ...makeFinalCheckPlumber({ operatingHours: null }).brand_config,
      bento_emergency: { operatingHours: "24/7" },
    },
  } as unknown as WaasTenant;
  const stored247Tier1 = buildTier1Variant(stored247Tenant, emergencyTemplate);
  assert.equal(stored247Tier1.variantLabel, "24/7 Response — Plumbing");
  assert.match(
    stored247Tier1.variantRationale,
    /using the "24\/7 Response" template/,
  );

  // 4. Authoritative entered business hours override stale stored bento "24/7" for metadata too
  const overrideTenant = {
    ...makeFinalCheckPlumber({ operatingHours: null }),
    onboarding_data: {
      operating_hours: "Mon-Fri 9AM-5PM",
    },
    brand_config: {
      ...makeFinalCheckPlumber({ operatingHours: null }).brand_config,
      bento_emergency: { operatingHours: "24/7" },
    },
  } as unknown as WaasTenant;
  const overrideTier1 = buildTier1Variant(overrideTenant, emergencyTemplate);
  assert.ok(
    !forbidden.test(overrideTier1.variantLabel) &&
      !isRoundTheClockHoursOrClaim(overrideTier1.variantLabel),
    `Entered business hours must override stale bento 24/7 in variantLabel: ${overrideTier1.variantLabel}`,
  );
  assert.ok(
    !forbidden.test(overrideTier1.variantRationale) &&
      !isRoundTheClockHoursOrClaim(overrideTier1.variantRationale),
    `Entered business hours must override stale bento 24/7 in variantRationale: ${overrideTier1.variantRationale}`,
  );
});

// ---------------------------------------------------------------------------
// 29. PR #381 R9 (5081122598): Tier 1 preserves tenant-entered Bento fields
//     (brands, responseMinutes, dispatchFee) and leaves unentered fields empty
//     (never pack defaults, never AI values).
// ---------------------------------------------------------------------------

test("PR #381 R9 (5081122598): buildTier1Variant + persistTier1Variant preserves entered Bento brands/responseMinutes/dispatchFee and leaves unentered ones empty", async () => {
  const emergencyTemplate = getTemplate("emergency");

  const makePersistStub = () => {
    const persisted: {
      variantRow: Record<string, unknown> | null;
      configRow: Record<string, unknown> | null;
    } = { variantRow: null, configRow: null };

    const client: SiteTemplateDbClient = {
      from(table: string) {
        if (table === "tenant_site_variants") {
          return {
            async upsert(payload: Record<string, unknown>) {
              persisted.variantRow = payload;
              return { error: null };
            },
          };
        }
        if (table === "site_templates") {
          return {
            select() {
              return {
                eq() {
                  return {
                    async maybeSingle() {
                      return {
                        data: { id: "tpl-emergency", slug: "emergency" },
                        error: null,
                      };
                    },
                  };
                },
              };
            },
          };
        }
        if (table === "tenant_site_config") {
          return {
            async upsert(payload: Record<string, unknown>) {
              persisted.configRow = payload;
              return { error: null };
            },
          };
        }
        throw new Error(`Unexpected table: ${table}`);
      },
    };

    return { client, persisted };
  };

  // 1. Full tenant-entered Bento values in brand_config.bento_emergency are preserved in Tier 1 & persisted stores
  const inputBrands = ["Kohler", "Rheem", "Bradford White"];
  const fullBentoTenant = {
    ...makeFinalCheckPlumber({ operatingHours: "Mon-Fri 8AM-5PM" }),
    brand_config: {
      ...makeFinalCheckPlumber({ operatingHours: "Mon-Fri 8AM-5PM" })
        .brand_config,
      bento_emergency: {
        brands: inputBrands,
        responseMinutes: 35,
        dispatchFee: 65,
      },
    },
  } as unknown as WaasTenant;

  const fullTier1 = buildTier1Variant(fullBentoTenant, emergencyTemplate);
  const fullDb = makePersistStub();
  await persistTier1Variant(fullBentoTenant.id, fullTier1, fullDb.client);

  const fullVariantSections = fullDb.persisted.variantRow
    ?.sections_json as SectionConfig[];
  const fullActiveSections = fullDb.persisted.configRow
    ?.active_sections_json as SectionConfig[];
  assert.deepEqual(fullActiveSections, fullVariantSections);

  const fullBento = fullActiveSections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.ok(fullBento, "Expected bento-emergency section in Tier 1 variant");
  assert.deepEqual(fullBento.config.brands, [
    "Kohler",
    "Rheem",
    "Bradford White",
  ]);
  assert.notEqual(
    fullBento.config.brands,
    inputBrands,
    "Preserved brands array should be cloned rather than aliasing input",
  );
  assert.equal(fullBento.config.responseMinutes, 35);
  assert.equal(fullBento.config.dispatchFee, 65);
  assert.equal(fullBento.config.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(
    fullBento.config.serviceArea,
    "Gurnee and surrounding Lake County",
  );

  // 2. Partial entered Bento (brands + $0 dispatchFee entered; responseMinutes unentered)
  const partialBentoTenant = {
    ...makeFinalCheckPlumber({ operatingHours: "Mon-Fri 8AM-5PM" }),
    brand_config: {
      ...makeFinalCheckPlumber({ operatingHours: "Mon-Fri 8AM-5PM" })
        .brand_config,
      bento_config: {
        brands: ["Moen", "Delta"],
        dispatchFee: 0,
      },
    },
  } as unknown as WaasTenant;

  const partialTier1 = buildTier1Variant(partialBentoTenant, emergencyTemplate);
  const partialBento = partialTier1.sections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.deepEqual(partialBento?.config.brands, ["Moen", "Delta"]);
  assert.equal(partialBento?.config.dispatchFee, 0);
  assert.equal(
    partialBento?.config.responseMinutes,
    undefined,
    "Unentered responseMinutes must stay empty (never pack default 45)",
  );

  // 3. Stored active_sections_json with only responseMinutes + stale "24/7" hours:
  //    preserves entered responseMinutes, leaves brands/dispatchFee empty, and
  //    overrides stale stored hours with authoritative entered business hours.
  const activeSectionsTenant = {
    ...makeFinalCheckPlumber({ operatingHours: null }),
    onboarding_data: {
      operating_hours: "Mon-Fri 9AM-5PM",
    },
    active_sections_json: [
      {
        section: "bento-emergency",
        enabled: true,
        order: 0,
        config: {
          responseMinutes: 50,
          operatingHours: "24/7",
        },
      },
    ],
  } as unknown as WaasTenant;

  const activeTier1 = buildTier1Variant(
    activeSectionsTenant,
    emergencyTemplate,
  );
  const activeBento = activeTier1.sections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.equal(activeBento?.config.responseMinutes, 50);
  assert.equal(activeBento?.config.brands, undefined);
  assert.equal(activeBento?.config.dispatchFee, undefined);
  assert.equal(activeBento?.config.operatingHours, "Mon-Fri 9AM-5PM");

  // 4. Tenant with NO entered Bento values: brands, responseMinutes, dispatchFee all stay empty
  const emptyBentoTenant = makeFinalCheckPlumber({
    operatingHours: "Mon-Fri 8AM-5PM",
  });
  const emptyTier1 = buildTier1Variant(emptyBentoTenant, emergencyTemplate);
  const emptyBento = emptyTier1.sections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.equal(
    emptyBento?.config.brands,
    undefined,
    "Unentered brands must stay empty (never pack defaults)",
  );
  assert.equal(
    emptyBento?.config.responseMinutes,
    undefined,
    "Unentered responseMinutes must stay empty",
  );
  assert.equal(
    emptyBento?.config.dispatchFee,
    undefined,
    "Unentered dispatchFee must stay empty",
  );
});
