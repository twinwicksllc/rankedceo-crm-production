import test from "node:test";
import assert from "node:assert/strict";
import {
  gbpStatusLabel,
  gbpSummaryLines,
  isGbpMeasured,
} from "./gbp-summary";
import type { GbpAnalysis } from "./gbp-analysis";

function makeGbp(overrides: Partial<GbpAnalysis> = {}): GbpAnalysis {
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
  } as GbpAnalysis;
}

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
