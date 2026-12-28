import test from "node:test";
import assert from "node:assert/strict";

import {
  TEMPLATE_REGISTRY,
  applyTenantContextToSections,
  extractTenantSectionContext,
  getTemplate,
  isRoundTheClockHoursOrClaim,
  isSameDayClaim,
  neutralizeUngated247Text,
  neutralizeUngatedSameDayStepTitle,
  resolveSections,
  tenantClaims247,
  tenantClaimsSameDay,
} from "@/lib/waas/templates/registry";
import {
  buildDeterministicVariants,
  buildProfile,
  generateSiteVariants,
} from "@/lib/waas/services/generate-site-content";
import {
  buildEditableFields,
  getBentoConfigDefaults,
  getSuggestedBentoBrands,
} from "@/lib/waas/client-edit/editable-fields";
import type { BrandConfigLike } from "@/lib/waas/client-edit/editable-fields";
import { getContentPack } from "@/lib/waas/content-packs";
import { resolveBentoBrands } from "@/components/waas/sections/BentoEmergencySection";
import type {
  BookingSectionContent,
  FAQSectionContent,
  HeroSectionContent,
  HowItWorksSectionContent,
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
