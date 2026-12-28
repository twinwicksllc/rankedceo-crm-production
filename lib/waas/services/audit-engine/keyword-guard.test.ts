import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectTradeBuckets,
  sanitizeIndustryKeywords,
} from "./keyword-guard";

describe("sanitizeIndustryKeywords", () => {
  it("strips HVAC keywords returned for a Digital Services company and synthesizes grounded queries", () => {
    const result = sanitizeIndustryKeywords({
      keywords: [
        "hvac repair lake villa",
        "ac repair lake villa",
        "furnace installation lake villa",
        "heating and cooling lake villa",
        "air conditioning service lake villa",
      ],
      explicitIndustry: null,
      detectedIndustry: "Digital Services",
      targetUrl: "https://twinwicks.com",
      searchLocation: "Lake Villa, IL",
      targetCount: 5,
    });

    assert.equal(result.sanitized, true);
    assert.equal(result.rejectedKeywords.length, 5);
    assert.equal(result.keywords.length, 5);
    for (const kw of result.keywords) {
      assert.equal(detectTradeBuckets(kw).has("hvac"), false);
      assert.match(kw, /digital services/i);
    }
    assert.ok(result.keywords.some((k) => /lake villa/i.test(k)));
  });

  it("prefers explicit industry over misclassified detected industry", () => {
    const result = sanitizeIndustryKeywords({
      keywords: ["ac repair austin", "furnace repair austin"],
      explicitIndustry: "Web Design Agency",
      detectedIndustry: "HVAC",
      targetUrl: "https://example.com",
      searchLocation: "Austin, TX",
      targetCount: 5,
    });

    assert.equal(result.sanitized, true);
    assert.equal(result.expectedIndustry, "Web Design Agency");
    assert.equal(result.keywords.length, 5);
    assert.ok(result.keywords.every((k) => /web design agency/i.test(k)));
  });

  it("keeps legitimate HVAC keywords untouched for an HVAC company", () => {
    const inputKeywords = [
      "hvac repair lake villa",
      "ac installation lake villa",
      "furnace repair lake villa",
    ];
    const result = sanitizeIndustryKeywords({
      keywords: inputKeywords,
      explicitIndustry: "HVAC",
      detectedIndustry: "HVAC",
      targetUrl: "https://coolairhvac.com",
      searchLocation: "Lake Villa, IL",
    });

    assert.equal(result.sanitized, false);
    assert.deepEqual(result.rejectedKeywords, []);
    assert.deepEqual(result.keywords, inputKeywords);
  });

  it("replaces only off-industry outliers while preserving matching trade keywords", () => {
    const result = sanitizeIndustryKeywords({
      keywords: [
        "plumber austin",
        "drain cleaning austin",
        "ac repair austin",
        "water heater repair austin",
        "emergency plumber austin",
      ],
      explicitIndustry: null,
      detectedIndustry: "Plumbing",
      targetUrl: "https://acmeplumbing.com",
      searchLocation: "Austin, TX",
      targetCount: 5,
    });

    assert.equal(result.sanitized, true);
    assert.deepEqual(result.rejectedKeywords, ["ac repair austin"]);
    assert.equal(result.keywords.length, 5);
    assert.ok(result.keywords.includes("plumber austin"));
    assert.ok(result.keywords.includes("drain cleaning austin"));
    assert.ok(!result.keywords.includes("ac repair austin"));
  });

  it("does not strip multi-trade keywords for a Plumbing & HVAC or Home Services company", () => {
    const mixed = ["plumber austin", "ac repair austin", "furnace repair austin"];
    const multiTrade = sanitizeIndustryKeywords({
      keywords: mixed,
      explicitIndustry: "Plumbing & HVAC",
      targetUrl: "https://allinone.com",
      searchLocation: "Austin, TX",
    });
    assert.equal(multiTrade.sanitized, false);
    assert.deepEqual(multiTrade.keywords, mixed);

    const umbrella = sanitizeIndustryKeywords({
      keywords: mixed,
      explicitIndustry: "Home Services",
      targetUrl: "https://homepros.com",
      searchLocation: "Austin, TX",
    });
    assert.equal(umbrella.sanitized, false);
    assert.deepEqual(umbrella.keywords, mixed);
  });

  it("catches trade mismatch using domain hint when industry labels are generic/empty", () => {
    const result = sanitizeIndustryKeywords({
      keywords: ["hvac repair austin", "ac installation austin"],
      explicitIndustry: null,
      detectedIndustry: "Local Business",
      targetUrl: "https://acmeplumbing.com",
      searchLocation: "Austin, TX",
      targetCount: 3,
    });

    assert.equal(result.sanitized, true);
    assert.equal(result.rejectedKeywords.length, 2);
    assert.ok(result.keywords.every((k) => /plumbing/i.test(k)));
  });

  it("keeps legitimate queries for Electrical, Legal Services, Dentistry, and Tree Service labels", () => {
    const cases: Array<{
      industry: string;
      legitKeywords: string[];
      offIndustry: string;
    }> = [
      {
        industry: "Electrical",
        legitKeywords: [
          "electrician lake villa",
          "electrical repair lake villa",
          "panel upgrade lake villa",
        ],
        offIndustry: "hvac repair lake villa",
      },
      {
        industry: "Legal Services",
        legitKeywords: [
          "personal injury attorney lake villa",
          "law firm lake villa",
          "lawyer lake villa",
        ],
        offIndustry: "ac repair lake villa",
      },
      {
        industry: "Dentistry",
        legitKeywords: [
          "dentist lake villa",
          "dental implants lake villa",
          "orthodontist lake villa",
        ],
        offIndustry: "plumber lake villa",
      },
      {
        industry: "Tree Service",
        legitKeywords: [
          "tree removal lake villa",
          "tree service lake villa",
          "landscaping lake villa",
        ],
        offIndustry: "furnace repair lake villa",
      },
    ];

    for (const { industry, legitKeywords, offIndustry } of cases) {
      const clean = sanitizeIndustryKeywords({
        keywords: legitKeywords,
        explicitIndustry: industry,
        targetUrl: "https://example.com",
        searchLocation: "Lake Villa, IL",
        targetCount: legitKeywords.length,
      });
      assert.equal(
        clean.sanitized,
        false,
        `expected ${industry} legitimate keywords to be kept`,
      );
      assert.deepEqual(clean.keywords, legitKeywords);

      const mixed = sanitizeIndustryKeywords({
        keywords: [...legitKeywords, offIndustry],
        explicitIndustry: industry,
        targetUrl: "https://example.com",
        searchLocation: "Lake Villa, IL",
        targetCount: legitKeywords.length + 1,
      });
      assert.equal(mixed.sanitized, true);
      assert.deepEqual(mixed.rejectedKeywords, [offIndustry]);
      for (const kw of legitKeywords) {
        assert.ok(mixed.keywords.includes(kw));
      }
      assert.ok(!mixed.keywords.includes(offIndustry));
    }
  });
});
