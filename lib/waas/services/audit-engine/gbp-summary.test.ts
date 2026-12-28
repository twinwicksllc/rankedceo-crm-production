import test, { describe, it } from "node:test";
import assert from "node:assert/strict";
import { analyzeGbp, type GbpAnalysis } from "./gbp-analysis";
import {
  gbpStatusLabel,
  gbpSummaryLines,
  isGbpMeasured,
} from "./gbp-summary";

const place = {
  position: 2,
  title: "Acme Plumbing LLC",
  address: "12 Main Street, Austin, TX",
  phone: "+1 512-555-0142",
  category: "Plumber",
  website: "https://acmeplumbing.com",
  rating: 4.6,
  ratingCount: 10,
};

function makeGbp(overrides: Record<string, unknown> = {}): GbpAnalysis {
  return {
    found: true,
    keyword: "candle shop Dallas",
    places_checked: 20,
    place: {
      position: 3,
      title: "Twin Wicks",
      category: "Candle store",
      rating: 4.9,
      rating_count: 42,
    },
    ...overrides,
  } as unknown as GbpAnalysis;
}

// ---------------------------------------------------------------------------
// Restored measured-path & analyzeGbp integration tests
// ---------------------------------------------------------------------------

describe("gbpSummaryLines", () => {
  it("never says the client has no profile when it was only absent from the results", () => {
    const gbp = analyzeGbp({
      places: [
        {
          ...place,
          website: "https://rival.com",
          title: "Rival",
          phone: "+1 737-555-0000",
        },
      ],
      targetUrl: "https://acmeplumbing.com",
      siteNap: null,
      competitorUrls: [],
      keyword: "plumber austin",
      location: "Austin, TX",
    });
    assert.ok(gbp);
    const [line] = gbpSummaryLines(gbp);
    assert.match(line, /not in the top 1 Google Maps results/i);
    assert.match(line, /does not mean you have no Google Business Profile/i);
  });

  it("states both values when the phone differs", () => {
    const gbp = analyzeGbp({
      places: [
        place,
        { ...place, position: 1, website: "https://a.com", ratingCount: 80 },
      ],
      targetUrl: "https://acmeplumbing.com",
      siteNap: {
        name: "Acme Plumbing",
        phone: "(512) 555-9999",
        address: null,
        source: "text",
      },
      competitorUrls: ["https://a.com"],
      keyword: "plumber austin",
      location: "Austin, TX",
    });
    assert.ok(gbp);
    const text = gbpSummaryLines(gbp).join("\n");
    assert.match(text, /Does not match your website/);
    assert.match(
      text,
      /Phone on your website: \(512\) 555-9999\. On Google: \+1 512-555-0142/,
    );
    assert.match(text, /the competitor we compared has 80/);
  });

  it("formats listing-found completeness, NAP mismatch details, and multi-competitor review gap", () => {
    const gbp = makeGbp({
      place: {
        position: 2,
        title: "Acme Plumbing LLC",
        category: "Plumber",
        rating: 4.6,
        rating_count: 10,
      },
      completeness: {
        score: 75,
        missing: ["hours", "photos"],
      },
      nap: {
        status: "mismatch",
        phone: "mismatch",
        address: "mismatch",
        name: "mismatch",
        site: {
          name: "Acme Plumbing",
          phone: "(512) 555-9999",
          address: "99 Oak Ave, Austin, TX",
        },
        gbp: {
          name: "Acme Plumbing LLC",
          phone: "+1 512-555-0142",
          address: "12 Main Street, Austin, TX",
        },
      },
      review_gap: {
        target_count: 10,
        target_rating: 4.6,
        competitor_median_count: 65,
        competitors_compared: 3,
      },
    });

    const text = gbpSummaryLines(gbp).join("\n");
    assert.match(text, /Listing found: Acme Plumbing LLC \(#2, Plumber\)\./);
    assert.match(
      text,
      /Profile completeness: 75\/100\. Missing or weak: hours, photos\./,
    );
    assert.match(
      text,
      /Name, address and phone: Does not match your website\./,
    );
    assert.match(
      text,
      /Phone on your website: \(512\) 555-9999\. On Google: \+1 512-555-0142\./,
    );
    assert.match(
      text,
      /Address on your website: 99 Oak Ave, Austin, TX\. On Google: 12 Main Street, Austin, TX\./,
    );
    assert.match(
      text,
      /Name on your website: Acme Plumbing\. On Google: Acme Plumbing LLC\./,
    );
    assert.match(
      text,
      /Google reviews: 10 \(rating 4\.6\); the 3 competitors we compared have a median of 65\./,
    );
  });

  it("falls back to place rating_count when review_gap is absent", () => {
    const lines = gbpSummaryLines(
      makeGbp({
        completeness: { score: 100, missing: [] },
        nap: { status: "match" },
      }),
    );
    const text = lines.join("\n");
    assert.match(text, /Profile completeness: 100\/100\./);
    assert.doesNotMatch(text, /Missing or weak/);
    assert.match(
      text,
      /Name, address and phone: Consistent with your website\./,
    );
    assert.match(text, /Google reviews: 42 \(rating 4\.9\)\./);
  });

  it("handles completeness without a missing array", () => {
    const lines = gbpSummaryLines(
      makeGbp({
        completeness: { score: 80 },
      }),
    );
    const text = lines.join("\n");
    assert.match(text, /Profile completeness: 80\/100\./);
    assert.doesNotMatch(text, /Missing or weak/);
  });

  it("handles malformed completeness.missing (string or non-string entries) without throwing", () => {
    const stringMissingLines = gbpSummaryLines(
      makeGbp({
        completeness: { score: 70, missing: "phone" },
      }),
    );
    const stringMissingText = stringMissingLines.join("\n");
    assert.match(stringMissingText, /Profile completeness: 70\/100\./);
    assert.doesNotMatch(stringMissingText, /Missing or weak/);

    const mixedMissingLines = gbpSummaryLines(
      makeGbp({
        completeness: { score: 70, missing: ["hours", null, 42, "", "photos"] },
      }),
    );
    const mixedMissingText = mixedMissingLines.join("\n");
    assert.match(
      mixedMissingText,
      /Profile completeness: 70\/100\. Missing or weak: hours, photos\./,
    );
  });

  it("handles NAP mismatch when site or gbp details are missing", () => {
    const linesWithoutSite = gbpSummaryLines(
      makeGbp({
        nap: {
          status: "mismatch",
          phone: "mismatch",
          address: "mismatch",
          name: "mismatch",
          gbp: {
            name: "Twin Wicks",
            phone: "+1 512-555-0142",
            address: "12 Main St",
          },
        },
      }),
    );
    const textWithoutSite = linesWithoutSite.join("\n");
    assert.match(
      textWithoutSite,
      /Name, address and phone: Does not match your website\./,
    );
    assert.doesNotMatch(textWithoutSite, /Phone on your website:/);
    assert.doesNotMatch(textWithoutSite, /Address on your website:/);
    assert.doesNotMatch(textWithoutSite, /Name on your website:/);

    const linesWithoutGbp = gbpSummaryLines(
      makeGbp({
        nap: {
          status: "mismatch",
          phone: "mismatch",
          address: "mismatch",
          name: "mismatch",
          site: {
            name: "Twin Wicks",
            phone: "(512) 555-9999",
            address: "99 Oak Ave",
          },
        },
      }),
    );
    const textWithoutGbp = linesWithoutGbp.join("\n");
    assert.match(
      textWithoutGbp,
      /Name, address and phone: Does not match your website\./,
    );
    assert.doesNotMatch(textWithoutGbp, /Phone on your website:/);
    assert.doesNotMatch(textWithoutGbp, /Address on your website:/);
    assert.doesNotMatch(textWithoutGbp, /Name on your website:/);
  });

  it("degrades invalid nap.status ('broken' or prototype keys) to the unknown label without 'undefined'", () => {
    for (const badStatus of ["broken", "toString", "constructor", undefined, null]) {
      const text = gbpSummaryLines(
        makeGbp({
          nap: { status: badStatus },
        }),
      ).join("\n");
      assert.match(
        text,
        /Name, address and phone: Could not be compared\./,
      );
      assert.doesNotMatch(text, /undefined|function|\[object Object\]/);
    }
  });

  it("renders not-measured copy instead of 'undefined' when nap.site and nap.gbp are empty objects or missing fields", () => {
    const emptyText = gbpSummaryLines(
      makeGbp({
        nap: {
          status: "mismatch",
          phone: "mismatch",
          address: "mismatch",
          name: "mismatch",
          site: {},
          gbp: {},
        },
      }),
    ).join("\n");

    assert.match(
      emptyText,
      /Phone on your website: not measured\. On Google: not measured\./,
    );
    assert.match(
      emptyText,
      /Address on your website: not measured\. On Google: not measured\./,
    );
    assert.match(
      emptyText,
      /Name on your website: not measured\. On Google: not measured\./,
    );
    assert.doesNotMatch(emptyText, /undefined|null|\[object Object\]/);

    const partialText = gbpSummaryLines(
      makeGbp({
        nap: {
          status: "mismatch",
          phone: "mismatch",
          site: { phone: "(512) 555-9999" },
          gbp: { phone: {} },
        },
      }),
    ).join("\n");
    assert.match(
      partialText,
      /Phone on your website: \(512\) 555-9999\. On Google: not measured\./,
    );
    assert.doesNotMatch(partialText, /undefined|\[object Object\]/);
  });

  it("never emits 'undefined', '[object Object]', or 'NaN' for malformed sibling fields in gbpSummaryLines and gbpStatusLabel", () => {
    const malformedFoundText = gbpSummaryLines(
      makeGbp({
        place: {
          title: undefined,
          position: {},
          category: {},
          rating: Number.NaN,
          rating_count: {},
        },
        completeness: { score: {}, missing: ["hours"] },
        review_gap: {
          target_count: 10,
          target_rating: {},
          competitor_median_count: 25,
          competitors_compared: undefined,
        },
      }),
    ).join("\n");
    assert.match(malformedFoundText, /Listing found\./);
    assert.match(
      malformedFoundText,
      /Google reviews: 10; compared competitors have a median of 25\./,
    );
    assert.doesNotMatch(
      malformedFoundText,
      /undefined|NaN|\[object Object\]/,
    );

    const malformedNotFoundText = gbpSummaryLines(
      makeGbp({
        found: false,
        place: null,
        places_checked: 10,
        keyword: undefined,
      }),
    ).join("\n");
    assert.match(
      malformedNotFoundText,
      /not in the top 10 Google Maps results for this search\./,
    );
    assert.doesNotMatch(
      malformedNotFoundText,
      /undefined|NaN|\[object Object\]/,
    );

    const statusWithoutPos = gbpStatusLabel(
      makeGbp({ place: { title: "Twin Wicks", position: undefined } }),
    );
    assert.equal(statusWithoutPos, "Listing found on Google Maps");
  });
});

describe("gbpStatusLabel", () => {
  it("reports not measured when Google Maps data is absent", () => {
    assert.equal(gbpStatusLabel(null), "Not measured in this audit");
    assert.equal(gbpStatusLabel(undefined), "Not measured in this audit");
  });

  it("never claims GBP Connected when absent from top Maps results", () => {
    const gbp = analyzeGbp({
      places: [
        {
          ...place,
          website: "https://rival.com",
          title: "Rival",
          phone: "+1 737-555-0000",
        },
      ],
      targetUrl: "https://acmeplumbing.com",
      siteNap: null,
      competitorUrls: [],
      keyword: "plumber austin",
      location: "Austin, TX",
    });
    const label = gbpStatusLabel(gbp);
    assert.equal(label, "Not in top 1 Maps results");
    assert.doesNotMatch(label, /connected/i);
  });

  it("reports listing position when found on Google Maps", () => {
    const gbp = analyzeGbp({
      places: [place],
      targetUrl: "https://acmeplumbing.com",
      siteNap: null,
      competitorUrls: [],
      keyword: "plumber austin",
      location: "Austin, TX",
    });
    assert.equal(gbpStatusLabel(gbp), "Listing found on Google Maps (#2)");
  });
});

// ---------------------------------------------------------------------------
// JOB-008 unmeasured / zero-result & isGbpMeasured coverage
// ---------------------------------------------------------------------------

test("isGbpMeasured: false when null, undefined, not found, or missing place", () => {
  assert.equal(isGbpMeasured(null), false);
  assert.equal(isGbpMeasured(undefined), false);
  assert.equal(
    isGbpMeasured(makeGbp({ found: false, place: null, places_checked: 0 })),
    false,
  );
  assert.equal(
    isGbpMeasured(makeGbp({ found: false, place: null, places_checked: 20 })),
    false,
  );
  assert.equal(
    isGbpMeasured(makeGbp({ found: true, place: null })),
    false,
  );
});

test("isGbpMeasured: true only when listing was found and place data exists", () => {
  assert.equal(isGbpMeasured(makeGbp()), true);
});

test("gbpStatusLabel: honest wording for unmeasured, 0-checked, not-found, and found states", () => {
  assert.equal(gbpStatusLabel(null), "Not measured in this audit");
  assert.equal(gbpStatusLabel(undefined), "Not measured in this audit");
  assert.equal(
    gbpStatusLabel(makeGbp({ found: false, place: null, places_checked: 0 })),
    "Could not be measured in this audit",
  );
  assert.equal(
    gbpStatusLabel(makeGbp({ found: false, place: null, places_checked: 20 })),
    "Not in top 20 Maps results",
  );
  assert.equal(
    gbpStatusLabel(makeGbp()),
    "Listing found on Google Maps (#3)",
  );
});

test("gbpSummaryLines: never claims 'top 0 Maps results' when lookup returned 0 places", () => {
  const lines = gbpSummaryLines(
    makeGbp({ found: false, place: null, places_checked: 0 }),
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0], /could not be measured/i);
  assert.doesNotMatch(lines[0], /top 0/i);
});

test("gbpSummaryLines: preserves not-in-top-N message when places_checked > 0", () => {
  const lines = gbpSummaryLines(
    makeGbp({ found: false, place: null, places_checked: 20 }),
  );
  assert.equal(lines.length, 1);
  assert.match(lines[0], /top 20 Google Maps results/);
});
