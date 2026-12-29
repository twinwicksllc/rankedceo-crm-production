import test from "node:test";
import assert from "node:assert/strict";

import {
  buildEditableFields,
  getBentoConfigDefaults,
  getSuggestedBentoBrands,
} from "./editable-fields";
import type { SectionConfig } from "@/lib/waas/templates/types";

// ---------------------------------------------------------------------------
// Config-field surfacing (Phase 8.6, audit finding 2.1)
// ---------------------------------------------------------------------------

function bentoSection(config: Record<string, unknown> = {}): SectionConfig {
  return {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config,
    content: { headline: "Emergency Service" },
  } as SectionConfig;
}

function aeoSection(config: Record<string, unknown> = {}): SectionConfig {
  return {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config,
    content: { headline: "Answers" },
  } as SectionConfig;
}

test("buildEditableFields surfaces bento-emergency config fields with correct paths/kinds", () => {
  const fields = buildEditableFields({
    sections: [bentoSection({ responseMinutes: 30, dispatchFee: 99 })],
    brandConfig: {},
  });

  const responseMinutes = fields.find(
    (f) => f.path === "sections[0].config.responseMinutes",
  );
  assert.ok(responseMinutes, "responseMinutes field should be present");
  assert.equal(responseMinutes?.kind, "number");
  assert.equal(responseMinutes?.value, "30");

  const dispatchFee = fields.find(
    (f) => f.path === "sections[0].config.dispatchFee",
  );
  assert.equal(dispatchFee?.value, "99");

  const visualDirection = fields.find(
    (f) => f.path === "sections[0].config.visualDirection",
  );
  assert.ok(visualDirection, "visualDirection field should be present");
  assert.equal(visualDirection?.kind, "select");
  assert.ok(
    visualDirection?.options?.some((o) => o.value === "signal"),
    "visualDirection should offer the signal preset",
  );
});

test("buildEditableFields falls back to the section's own default when config key is absent", () => {
  // No config at all — every config field should still appear, matching what
  // each section itself actually falls back to:
  // - Clean UI/structural defaults (visualDirection, emergencyLabel,
  //   standardLabel, AEO limits) fall back to their documented defaults.
  // - Optional business-claim fields on bento-emergency (responseMinutes,
  //   dispatchFee, operatingHours, serviceArea, brands without trade) stay
  //   blank ("") instead of fabricating 45 / 89 / 24-7 / HVAC defaults.
  const fields = buildEditableFields({
    sections: [bentoSection(), aeoSection()],
    brandConfig: {},
  });

  const byPath = (path: string) => fields.find((f) => f.path === path);

  // Clean UI defaults on bento-emergency still fall back.
  assert.equal(byPath("sections[0].config.visualDirection")?.value, "signal");
  assert.equal(
    byPath("sections[0].config.emergencyLabel")?.value,
    "Emergency Mode ON",
  );
  assert.equal(
    byPath("sections[0].config.standardLabel")?.value,
    "Standard Dispatch",
  );

  // Unentered business-claim fields are still surfaced, but start blank (never
  // fabricated 45 / 89 / 24-7 / cross-trade HVAC brand values).
  const responseMinutes = byPath("sections[0].config.responseMinutes");
  assert.ok(responseMinutes, "responseMinutes field should still be surfaced");
  assert.equal(responseMinutes?.value, "");

  const dispatchFee = byPath("sections[0].config.dispatchFee");
  assert.ok(dispatchFee, "dispatchFee field should still be surfaced");
  assert.equal(dispatchFee?.value, "");

  const operatingHours = byPath("sections[0].config.operatingHours");
  assert.ok(operatingHours, "operatingHours field should still be surfaced");
  assert.equal(operatingHours?.value, "");

  const serviceArea = byPath("sections[0].config.serviceArea");
  assert.ok(serviceArea, "serviceArea field should still be surfaced");
  assert.equal(serviceArea?.value, "");

  const brands = byPath("sections[0].config.brands");
  assert.ok(brands, "brands field should still be surfaced");
  assert.equal(brands?.value, "");

  // Clean numeric/boolean defaults on answer-first-aeo still fall back too.
  assert.equal(byPath("sections[1].config.maxItems")?.value, "6");
  assert.equal(byPath("sections[1].config.maxAnswerWords")?.value, "70");
  assert.equal(byPath("sections[1].config.includeJsonLd")?.value, "true");
});

test("buildEditableFields surfaces answer-first-aeo config fields (maxItems/maxAnswerWords/includeJsonLd)", () => {
  const fields = buildEditableFields({
    sections: [
      aeoSection({ maxItems: 4, maxAnswerWords: 50, includeJsonLd: false }),
    ],
    brandConfig: {},
  });

  const maxItems = fields.find((f) => f.path === "sections[0].config.maxItems");
  assert.equal(maxItems?.kind, "number");
  assert.equal(maxItems?.value, "4");

  const includeJsonLd = fields.find(
    (f) => f.path === "sections[0].config.includeJsonLd",
  );
  assert.equal(includeJsonLd?.kind, "boolean");
  assert.equal(includeJsonLd?.value, "false");
});

test("buildEditableFields serializes array config values (brands) as a comma-joined string", () => {
  const fields = buildEditableFields({
    sections: [bentoSection({ brands: ["Kohler", "Moen"] })],
    brandConfig: {},
  });

  const brands = fields.find((f) => f.path === "sections[0].config.brands");
  assert.equal(brands?.kind, "string_list");
  assert.equal(brands?.value, "Kohler, Moen");
});

// ---------------------------------------------------------------------------
// JOB-012: pack defaultBrands must never populate editable/stored brands
// unless explicitly entered by the tenant, while remaining available as an
// explicit suggestion source (JOB-007 / JOB-010).
// ---------------------------------------------------------------------------

test("JOB-012: buildEditableFields leaves brands empty for a plumber with no entered brands", () => {
  const fields = buildEditableFields({
    sections: [bentoSection()],
    brandConfig: {
      business_name: "Final Check Plumbing LLC",
      operating_hours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      service_area: "Gurnee and surrounding Lake County",
    },
    primaryTrade: "Plumbing",
    operatingHours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
    serviceArea: "Gurnee and surrounding Lake County",
    targetLocation: "Gurnee, IL",
  });

  const byPath = (path: string) => fields.find((f) => f.path === path);

  assert.equal(
    byPath("sections[0].config.brands")?.value,
    "",
    "pack defaultBrands must not pre-fill editable Brands Serviced",
  );
  assert.equal(byPath("sections[0].config.responseMinutes")?.value, "");
  assert.equal(byPath("sections[0].config.dispatchFee")?.value, "");
  assert.equal(
    byPath("sections[0].config.operatingHours")?.value,
    "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
  );
  assert.equal(
    byPath("sections[0].config.serviceArea")?.value,
    "Gurnee and surrounding Lake County",
  );

  // Explicit suggestion helper still returns trade-correct plumber brands (JOB-007).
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
});

test("JOB-012: buildEditableFields preserves tenant-entered brands for a plumber", () => {
  const fieldsFromArray = buildEditableFields({
    sections: [bentoSection({ brands: ["Kohler", "Moen"] })],
    brandConfig: {},
    primaryTrade: "Plumbing",
  });
  assert.equal(
    fieldsFromArray.find((f) => f.path === "sections[0].config.brands")?.value,
    "Kohler, Moen",
  );

  const fieldsFromCsv = buildEditableFields({
    sections: [bentoSection({ brands: "Delta, Bradford White" })],
    brandConfig: {},
    primaryTrade: "Plumbing",
  });
  assert.equal(
    fieldsFromCsv.find((f) => f.path === "sections[0].config.brands")?.value,
    "Delta, Bradford White",
  );
});

test("buildEditableFields does not surface config fields for disabled sections", () => {
  const disabledBento = bentoSection({ responseMinutes: 30 });
  disabledBento.enabled = false;

  const fields = buildEditableFields({
    sections: [disabledBento],
    brandConfig: {},
  });

  const responseMinutes = fields.find(
    (f) => f.path === "sections[0].config.responseMinutes",
  );
  assert.equal(
    responseMinutes,
    undefined,
    "disabled sections should not surface config fields",
  );
});

test("buildEditableFields does not add config fields for sections with no config-field definitions", () => {
  const heroSection = {
    section: "hero",
    enabled: true,
    order: 0,
    config: { someRandomKey: "value" },
    content: { headline: "Welcome" },
  } as SectionConfig;

  const fields = buildEditableFields({
    sections: [heroSection],
    brandConfig: {},
  });

  const configFields = fields.filter((f) => f.path.includes(".config."));
  assert.equal(configFields.length, 0);
});

// ---------------------------------------------------------------------------
// Edit paths must address the stored array, not the 1-based `order` value.
// Generators write order = index + 1 (see templates/registry.ts `ordered()`).
// ---------------------------------------------------------------------------

import { setValueAtPath, getValueAtPath } from "./content-paths";
import type { JsonValue } from "./content-paths";

function generated(): SectionConfig[] {
  return [
    {
      section: "hero",
      enabled: true,
      order: 1,
      config: {},
      content: { headline: "HERO headline" },
    },
    {
      section: "about",
      enabled: true,
      order: 2,
      config: {},
      content: { headline: "ABOUT headline" },
    },
    {
      section: "faq",
      enabled: true,
      order: 3,
      config: {},
      content: { headline: "FAQ headline" },
    },
  ] as SectionConfig[];
}

function applyEdit(
  sections: SectionConfig[],
  path: string,
  value: string,
): SectionConfig[] {
  const wrapped = { sections } as unknown as JsonValue;
  const res = setValueAtPath(wrapped, path, value);
  assert.ok(res.ok);
  return (res as unknown as { result: { sections: SectionConfig[] } }).result
    .sections;
}

test("editing a headline changes that section (1-based order data)", () => {
  const sections = generated();
  const fields = buildEditableFields({ sections, brandConfig: {} });

  for (const [i, name] of [
    [0, "HERO"],
    [1, "ABOUT"],
    [2, "FAQ"],
  ] as const) {
    const field = fields.find(
      (f) =>
        f.scope === "section" &&
        f.path.endsWith(".content.headline") &&
        f.value === `${name} headline`,
    );
    assert.ok(field, `${name} headline field exists`);
    assert.equal(field?.path, `sections[${i}].content.headline`);

    const after = applyEdit(sections, field!.path, "NEW");
    assert.equal(after.length, 3, "no stray entry appended");
    assert.equal((after[i].content as Record<string, string>).headline, "NEW");
    // the other two are untouched
    for (const j of [0, 1, 2].filter((x) => x !== i)) {
      assert.deepEqual(after[j], sections[j]);
    }
  }
});

test("toggle path and id use the array index too", () => {
  const fields = buildEditableFields({
    sections: generated(),
    brandConfig: {},
  });
  const toggles = fields.filter((f) => f.kind === "toggle");
  assert.deepEqual(
    toggles.map((t) => t.path),
    ["sections[0].enabled", "sections[1].enabled", "sections[2].enabled"],
  );
  assert.deepEqual(
    toggles.map((t) => t.id),
    ["sec-0-enabled", "sec-1-enabled", "sec-2-enabled"],
  );
  assert.deepEqual(
    toggles.map((t) => t.sectionOrder),
    [0, 1, 2],
  );
  assert.deepEqual(
    toggles.map((t) => t.sectionId),
    ["hero", "about", "faq"],
  );
  // value read back through the same path matches the section
  const wrapped = { sections: generated() } as unknown as JsonValue;
  assert.equal(getValueAtPath(wrapped, "sections[1].enabled"), true);
});

test("array NOT sorted by order: paths follow the array, labels follow order", () => {
  const [hero, about, faq] = generated();
  // stored array order: faq, hero, about  (order values 3, 1, 2)
  const sections = [faq, hero, about];
  const fields = buildEditableFields({ sections, brandConfig: {} });

  const heroField = fields.find((f) => f.value === "HERO headline");
  assert.equal(heroField?.path, "sections[1].content.headline");
  const faqField = fields.find((f) => f.value === "FAQ headline");
  assert.equal(faqField?.path, "sections[0].content.headline");

  // display group is numbered by sorted position: hero is 1st
  assert.ok(heroField?.group.startsWith("1."), heroField?.group);
  assert.ok(faqField?.group.startsWith("3."), faqField?.group);

  const after = applyEdit(sections, heroField!.path, "NEW");
  assert.equal(after.length, 3);
  assert.equal((after[1].content as Record<string, string>).headline, "NEW");
});

test("order values with gaps still address the right array slot", () => {
  const sections = generated().map((s, i) => ({ ...s, order: (i + 1) * 10 }));
  const fields = buildEditableFields({ sections, brandConfig: {} });
  const about = fields.find((f) => f.value === "ABOUT headline");
  assert.equal(about?.path, "sections[1].content.headline");
});

// ---------------------------------------------------------------------------
// Owner-entered reviews (B1): every slot is surfaced even when empty
// ---------------------------------------------------------------------------

test("buildEditableFields always surfaces all review slots and Google fields", () => {
  const sections = [
    {
      section: "reviews",
      enabled: true,
      order: 1,
      config: {},
      content: { headline: "What Our Customers Say" },
    } as SectionConfig,
  ];
  const fields = buildEditableFields({ sections, brandConfig: {} });
  const paths = fields.map((f) => f.path);
  assert.ok(paths.includes("sections[0].content.ownerGoogleRating"));
  assert.ok(paths.includes("sections[0].content.ownerGoogleReviewCount"));
  for (let i = 0; i < 6; i++) {
    for (const key of ["author", "rating", "text", "date"]) {
      assert.ok(
        paths.includes(`sections[0].content.ownerReviews[${i}].${key}`),
        `${i}.${key}`,
      );
    }
  }
  assert.ok(!paths.includes("sections[0].content.ownerReviews[6].author"));
  const rating = fields.find((f) => f.path.endsWith("ownerReviews[0].rating"));
  assert.equal(rating?.kind, "select");
  assert.equal(rating?.value, "");
});

test("buildEditableFields shows stored review values and skips disabled sections", () => {
  const stored = {
    section: "reviews",
    enabled: true,
    order: 1,
    config: {},
    content: {
      ownerReviews: [
        { author: "Pat Lee", rating: 4, text: "Great", date: null },
      ],
      ownerGoogleRating: 4.8,
      ownerGoogleReviewCount: 37,
    },
  } as unknown as SectionConfig;
  const fields = buildEditableFields({ sections: [stored], brandConfig: {} });
  const val = (suffix: string) =>
    fields.find((f) => f.path.endsWith(suffix))?.value;
  assert.equal(val("ownerReviews[0].author"), "Pat Lee");
  assert.equal(val("ownerReviews[0].rating"), "4");
  assert.equal(val("ownerReviews[0].date"), "");
  assert.equal(val("ownerGoogleRating"), "4.8");
  assert.equal(val("ownerGoogleReviewCount"), "37");

  const off = { ...stored, enabled: false } as SectionConfig;
  const none = buildEditableFields({ sections: [off], brandConfig: {} });
  assert.ok(!none.some((f) => f.path.includes("ownerReviews[")));
});

// ---------------------------------------------------------------------------
// B3 PR 3: services is locked like hero and booking
// ---------------------------------------------------------------------------

test("hero, services and booking toggles are locked; others are not", () => {
  const mk = (section: string, order: number) =>
    ({
      id: section,
      section,
      enabled: true,
      order,
      config: {},
      content: {},
    }) as unknown as SectionConfig;
  const fields = buildEditableFields({
    sections: [
      mk("hero", 0),
      mk("services", 1),
      mk("about", 2),
      mk("booking", 3),
    ],
    brandConfig: {},
  });
  const toggle = (id: string) =>
    fields.find((f) => f.kind === "toggle" && f.sectionId === id);
  for (const id of ["hero", "services", "booking"]) {
    assert.equal(toggle(id)?.maxLength, -1, `${id} should be locked`);
  }
  assert.notEqual(toggle("about")?.maxLength, -1);
});
