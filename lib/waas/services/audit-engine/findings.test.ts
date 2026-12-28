import test from "node:test";
import assert from "node:assert/strict";
import {
  buildOpportunities,
  filterUnmeasuredGbpFindings,
  isGbpDependentFinding,
  taglineFromOpportunities,
} from "./findings";

// ---------------------------------------------------------------------------
// isGbpDependentFinding
// ---------------------------------------------------------------------------

test("isGbpDependentFinding: recognizes all GBP finding types", () => {
  assert.equal(isGbpDependentFinding("gbp_not_found"), true);
  assert.equal(isGbpDependentFinding("gbp_incomplete"), true);
  assert.equal(isGbpDependentFinding("nap_mismatch"), true);
  assert.equal(isGbpDependentFinding("review_gap"), true);
  assert.equal(isGbpDependentFinding("gbp_custom_check"), true);
  assert.equal(isGbpDependentFinding("google_business_profile"), true);
});

test("isGbpDependentFinding: recognizes GBP copy in descriptions", () => {
  assert.equal(
    isGbpDependentFinding(
      "local_seo",
      "Claim your free Google Business Profile report to fix listing gaps.",
    ),
    true,
  );
  assert.equal(
    isGbpDependentFinding("citation", "Update your GBP categories and hours."),
    true,
  );
  assert.equal(
    isGbpDependentFinding("legacy", "Verify your Google My Business listing."),
    true,
  );
});

test("isGbpDependentFinding: does not flag non-GBP findings", () => {
  assert.equal(
    isGbpDependentFinding(
      "on_page_missing_title",
      "Homepage is missing a title tag.",
    ),
    false,
  );
  assert.equal(
    isGbpDependentFinding(
      "missing_keyword",
      "Competitor ranks #2 for 'dallas roofer'.",
    ),
    false,
  );
  assert.equal(
    isGbpDependentFinding(
      "render-blocking-resources",
      "Eliminate render-blocking resources (saves ~1.2s)",
    ),
    false,
  );
});

// ---------------------------------------------------------------------------
// filterUnmeasuredGbpFindings
// ---------------------------------------------------------------------------

test("filterUnmeasuredGbpFindings: removes GBP findings when unmeasured and keeps non-GBP", () => {
  const items = [
    { type: "gbp_not_found", description: "Not found on Google Maps" },
    { type: "nap_mismatch", description: "Phone differs from Google listing" },
    { type: "review_gap", description: "Fewer reviews than local competitors" },
    {
      type: "custom_cta",
      description: "Optimize your Google Business Profile listing",
    },
    { type: "on_page_missing_h1", description: "Homepage has no H1 heading." },
  ];

  const filtered = filterUnmeasuredGbpFindings(items, false);
  assert.deepEqual(
    filtered.map((i) => i.type),
    ["on_page_missing_h1"],
  );
});

test("filterUnmeasuredGbpFindings: preserves all items when GBP was measured", () => {
  const items = [
    { type: "gbp_incomplete", description: "Missing hours" },
    { type: "on_page_missing_h1", description: "Homepage has no H1 heading." },
  ];

  const kept = filterUnmeasuredGbpFindings(items, true);
  assert.equal(kept.length, 2);
  assert.deepEqual(
    kept.map((i) => i.type),
    ["gbp_incomplete", "on_page_missing_h1"],
  );
});

// ---------------------------------------------------------------------------
// buildOpportunities (GBP suppression)
// ---------------------------------------------------------------------------

test("buildOpportunities: suppresses GBP opportunities when gbpMeasured is false", () => {
  const opps = buildOpportunities({
    missingKeywords: [],
    speed: [
      {
        id: "largest-contentful-paint",
        title: "Reduce LCP",
        savings_ms: 1200,
        impact: "high",
      },
    ],
    gbp: [
      {
        id: "gbp_not_found",
        title: "Not found on Google Maps",
        fix: "Claim and verify your Google Business Profile.",
        impact: "high",
      },
      {
        id: "review_gap",
        title: "Review gap",
        fix: "Ask customers for Google reviews.",
        impact: "medium",
      },
    ],
    gbpMeasured: false,
    onPage: [
      {
        id: "on_page_missing_h1",
        title: "Missing H1",
        fix: "Add one H1 heading.",
        severity: "warning",
        impact: "medium",
      },
    ],
  });

  assert.deepEqual(
    opps.map((o) => o.type),
    ["largest-contentful-paint", "on_page_missing_h1"],
  );
});

test("buildOpportunities: retains GBP opportunities when gbpMeasured is true or omitted", () => {
  const baseInput = {
    missingKeywords: [],
    speed: [],
    gbp: [
      {
        id: "nap_mismatch",
        title: "Phone mismatch",
        fix: "Match phone on site and Google Business Profile.",
        impact: "high",
      },
    ],
    onPage: [],
  };

  const measured = buildOpportunities({ ...baseInput, gbpMeasured: true });
  assert.deepEqual(
    measured.map((o) => o.type),
    ["nap_mismatch"],
  );

  // Backwards compatibility for callers that do not pass gbpMeasured.
  const omitted = buildOpportunities(baseInput);
  assert.deepEqual(
    omitted.map((o) => o.type),
    ["nap_mismatch"],
  );
});

test("taglineFromOpportunities: ignores GBP findings when gbpMeasured is false", () => {
  const opps = [
    {
      type: "gbp_not_found",
      description: "Claim your Google Business Profile",
      estimated_impact: "high" as const,
    },
    {
      type: "on_page_missing_title",
      description: "Add title tag",
      estimated_impact: "high" as const,
    },
  ];

  assert.equal(
    taglineFromOpportunities(opps, { gbpMeasured: false }),
    "Improving missing title for better performance.",
  );
  assert.equal(
    taglineFromOpportunities(opps, { gbpMeasured: true }),
    "Improving missing title and gbp not found for better performance.",
  );
});
