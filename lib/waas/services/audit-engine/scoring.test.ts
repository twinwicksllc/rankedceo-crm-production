import test from "node:test";
import assert from "node:assert/strict";
import {
  computeOverallScore,
  computeOverallScoreV2,
  getDisplayScore,
  gradeFromScore,
  positionToPoints,
  reconcileCompetitiveScore,
  searchVisibilityScore,
  SCORE_VERSION,
  type ScoreInputs,
} from "./scoring";

const full: ScoreInputs = {
  visibility: 80,
  competitive: 70,
  localPack: 60,
  gbp: 80,
  onPage: 100,
  speed: 90,
  seo: 100,
  accessibility: 100,
  bestPractices: 100,
};

test("positionToPoints: anchors, interpolation, unranked", () => {
  assert.equal(positionToPoints(1), 100);
  assert.equal(positionToPoints(3), 90);
  assert.equal(positionToPoints(10), 60);
  assert.equal(positionToPoints(100), 0);
  assert.equal(positionToPoints(null), 0);
  assert.equal(positionToPoints(250), 0);
  assert.equal(positionToPoints(0), 0);
  assert.ok(positionToPoints(6) < 90 && positionToPoints(6) > 60);
});

test("searchVisibilityScore: unranked keywords count as 0, empty is null", () => {
  assert.equal(searchVisibilityScore([]), null);
  assert.equal(searchVisibilityScore([1, null]), 50);
  assert.equal(searchVisibilityScore([null, null, null]), 0);
});

test("searchVisibilityScore: failed keyword searches make it not measured, not inflated", () => {
  // 3 keywords requested, only the best one came back
  assert.equal(searchVisibilityScore([1], 3), null);
  assert.equal(searchVisibilityScore([1, null, 10], 3), 53);
  // default keeps the old behaviour (all positions given are all requested)
  assert.equal(searchVisibilityScore([1]), 100);
});

test("v3: weights sum to 1 and score matches hand calculation", () => {
  const r = computeOverallScoreV2(full);
  const sum = r.components.reduce((s, c) => s + c.weight, 0);
  assert.ok(Math.abs(sum - 1) < 0.001);
  // .30*80 + .15*70 + .10*60 + .10*80 + .10*100 + .15*90 + .04*100 + .03*100 + .03*100
  // = 24 + 10.5 + 6 + 8 + 10 + 13.5 + 4 + 3 + 3
  assert.equal(r.score, 82);
  assert.equal(r.grade, "A");
  assert.equal(r.version, SCORE_VERSION);
  assert.equal(SCORE_VERSION, 3);
  assert.deepEqual(r.notMeasured, []);
});

test("v3: no GBP data shares its weight instead of counting as 0", () => {
  const r = computeOverallScoreV2({ ...full, gbp: null });
  const gbp = r.components.find((c) => c.key === "gbp");
  assert.equal(gbp?.measured, false);
  assert.equal(gbp?.weight, 0);
  assert.deepEqual(r.notMeasured, ["Google Business Profile"]);
  const sum = r.components.reduce((s, c) => s + c.weight, 0);
  assert.ok(Math.abs(sum - 1) < 0.001);
});

test("v2: a fast site that is invisible in Google does NOT score well", () => {
  const r = computeOverallScoreV2({
    ...full,
    visibility: 0,
    competitive: 0,
    localPack: 0,
    gbp: 0,
    speed: 100,
    seo: 100,
    accessibility: 100,
    bestPractices: 100,
  });
  // legacy formula would give 100 here
  assert.ok(r.score <= 40, `expected <= 40, got ${r.score}`);
  assert.equal(
    computeOverallScore(100, 100, 100, 100).score,
    100,
    "documents the old behaviour",
  );
});

test("v2: unmeasured components share their weight and are listed", () => {
  const r = computeOverallScoreV2({
    ...full,
    localPack: null,
    competitive: null,
  });
  assert.deepEqual(r.notMeasured, [
    "Competitive position",
    "Google Maps (local pack)",
  ]);
  const sum = r.components.reduce((s, c) => s + c.weight, 0);
  assert.ok(Math.abs(sum - 1) < 0.001);
  assert.ok(r.components.find((c) => c.key === "local_pack")?.weight === 0);
});

test("v2: nothing measured gives 0 and no divide-by-zero", () => {
  const r = computeOverallScoreV2({
    visibility: null,
    competitive: null,
    localPack: null,
    gbp: null,
    onPage: null,
    speed: null,
    seo: null,
    accessibility: null,
    bestPractices: null,
  });
  assert.equal(r.score, 0);
  assert.equal(r.grade, "F");
  assert.equal(r.notMeasured.length, 9);
});

test("v2: inputs are clamped to 0-100", () => {
  const r = computeOverallScoreV2({ ...full, speed: 250, seo: -5 });
  assert.equal(r.components.find((c) => c.key === "speed")?.score, 100);
  assert.equal(r.components.find((c) => c.key === "seo")?.score, 0);
});

test("grade thresholds", () => {
  assert.equal(gradeFromScore(80), "A");
  assert.equal(gradeFromScore(79), "B");
  assert.equal(gradeFromScore(65), "B");
  assert.equal(gradeFromScore(50), "C");
  assert.equal(gradeFromScore(35), "D");
  assert.equal(gradeFromScore(34), "F");
});

test("getDisplayScore: legacy summary keeps the old formula and score", () => {
  const d = getDisplayScore({
    performance_score: 90,
    seo_score: 80,
    mobile_score: 90,
    accessibility_score: 70,
    overall_score: 85,
  });
  assert.equal(d.version, 1);
  assert.equal(d.score, Math.round(90 * 0.4 + 80 * 0.3 + 90 * 0.2 + 70 * 0.1));
  assert.equal(d.components.length, 4);
});

test("getDisplayScore: v2 summary returns the stored breakdown", () => {
  const r = computeOverallScoreV2(full);
  const d = getDisplayScore({
    performance_score: 90,
    seo_score: 100,
    mobile_score: 90,
    accessibility_score: 100,
    overall_score: r.score,
    score_version: SCORE_VERSION,
    overall_score_components: r.components,
    overall_score_formula: r.formula,
  });
  assert.equal(d.version, SCORE_VERSION);
  assert.equal(d.score, r.score);
  assert.equal(d.components.length, 9);
});

test("getDisplayScore: a stored v2 report is still shown as stored after the v3 bump", () => {
  const d = getDisplayScore({
    performance_score: 90,
    seo_score: 100,
    mobile_score: 90,
    accessibility_score: 100,
    overall_score: 83,
    score_version: 2,
    overall_score_components: [
      { label: "Google search visibility", weight: 0.35, score: 80, contribution: 28, measured: true },
      { label: "Site speed (mobile)", weight: 0.65, score: 90, contribution: 58.5, measured: true },
    ],
    overall_score_formula: "35% Google search visibility + 65% Site speed (mobile)",
  });
  assert.equal(d.version, 2);
  assert.equal(d.score, 83);
  assert.equal(d.components.length, 2);
});

test("getDisplayScore: v2 flag without components falls back to legacy", () => {
  const d = getDisplayScore({
    performance_score: 50,
    seo_score: 50,
    mobile_score: 50,
    accessibility_score: 50,
    score_version: SCORE_VERSION,
  });
  assert.equal(d.version, 1);
  assert.equal(d.score, 50);
});

test("reconcileCompetitiveScore: prefers actual ranked-keyword count over visibility === 0", () => {
  assert.equal(reconcileCompetitiveScore(0, 100), 0);
  assert.equal(reconcileCompetitiveScore(0, 75), 0);
  assert.equal(reconcileCompetitiveScore(0, null), null);
  assert.equal(reconcileCompetitiveScore(45, 100), 100);
  assert.equal(reconcileCompetitiveScore(null, 80), 80);
  // Position 100 scores 0 points and near-bottom ranks round to 0 visibility,
  // but if at least one keyword actually ranks, preserve the competitive score.
  assert.equal(reconcileCompetitiveScore(0, 75, 1), 75);
  assert.equal(reconcileCompetitiveScore(0, 60, 2), 60);
  // Confirmed 0 ranked keywords still clears competitive score.
  assert.equal(reconcileCompetitiveScore(0, 100, 0), 0);
  assert.equal(reconcileCompetitiveScore(null, 80, 0), 0);
});

test("v3: competitive position cannot be 100 when 0 keywords rank, but is preserved when keywords rank at near-bottom positions (visibility rounds to 0)", () => {
  const zeroRanked = computeOverallScoreV2({
    ...full,
    visibility: 0,
    rankedKeywords: 0,
    competitive: 100,
    localPack: null,
    gbp: null,
  });
  const zeroComp = zeroRanked.components.find((c) => c.key === "competitive");
  assert.equal(zeroComp?.measured, true);
  assert.equal(zeroComp?.score, 0);
  assert.equal(zeroComp?.contribution, 0);
  assert.ok(zeroRanked.score <= 45, `expected <= 45, got ${zeroRanked.score}`);

  // Example: 1 keyword at position 100 (or 99 across 5 terms) -> visibility rounds to 0
  const nearBottomVisibility = searchVisibilityScore([100, null, null, null, null], 5);
  assert.equal(nearBottomVisibility, 0);
  const nearBottom = computeOverallScoreV2({
    ...full,
    visibility: nearBottomVisibility,
    rankedKeywords: 1,
    competitive: 70,
    localPack: null,
    gbp: null,
  });
  const nearBottomComp = nearBottom.components.find((c) => c.key === "competitive");
  assert.equal(nearBottomComp?.score, 70);
  assert.ok(nearBottom.score > zeroRanked.score);
});

test("getDisplayScore: preserves competitive score on stored report when measured_keywords > 0 even if visibility rounded to 0", () => {
  const d = getDisplayScore({
    performance_score: 90,
    seo_score: 100,
    mobile_score: 90,
    accessibility_score: 100,
    measured_keywords: 1,
    evaluated_keywords: 5,
    overall_score: 52,
    score_version: 3,
    overall_score_components: [
      { label: "Google search visibility", weight: 0.375, score: 0, contribution: 0, measured: true },
      { label: "Competitive position", weight: 0.1875, score: 70, contribution: 13.1, measured: true },
      { label: "On-page SEO", weight: 0.125, score: 80, contribution: 10, measured: true },
      { label: "Site speed (mobile)", weight: 0.1875, score: 90, contribution: 16.9, measured: true },
      { label: "Lighthouse SEO", weight: 0.05, score: 100, contribution: 5, measured: true },
      { label: "Accessibility", weight: 0.0375, score: 100, contribution: 3.8, measured: true },
      { label: "Best practices", weight: 0.0375, score: 100, contribution: 3.8, measured: true },
    ],
    overall_score_formula: "38% Google search visibility + 19% Competitive position",
  });
  const comp = d.components.find((c) => c.label === "Competitive position");
  assert.equal(comp?.score, 70);
  assert.equal(d.score, 52);
  assert.equal(d.grade, "C");
});

test("getDisplayScore: reconciles stored report claiming Competitive position 100 with 0/5 keywords ranking", () => {
  const d = getDisplayScore({
    performance_score: 90,
    seo_score: 100,
    mobile_score: 90,
    accessibility_score: 100,
    measured_keywords: 0,
    evaluated_keywords: 5,
    overall_score: 62,
    score_version: 3,
    overall_score_components: [
      { label: "Google search visibility", weight: 0.375, score: 0, contribution: 0, measured: true },
      { label: "Competitive position", weight: 0.1875, score: 100, contribution: 18.8, measured: true },
      { label: "On-page SEO", weight: 0.125, score: 80, contribution: 10, measured: true },
      { label: "Site speed (mobile)", weight: 0.1875, score: 90, contribution: 16.9, measured: true },
      { label: "Lighthouse SEO", weight: 0.05, score: 100, contribution: 5, measured: true },
      { label: "Accessibility", weight: 0.0375, score: 100, contribution: 3.8, measured: true },
      { label: "Best practices", weight: 0.0375, score: 100, contribution: 3.8, measured: true },
    ],
    overall_score_formula: "38% Google search visibility + 19% Competitive position",
  });
  const comp = d.components.find((c) => c.label === "Competitive position");
  assert.equal(comp?.score, 0);
  assert.equal(comp?.contribution, 0);
  // 0 + 0 + 10 + 16.875 + 5 + 3.75 + 3.75 = 39.375 -> 39 (Grade D)
  assert.equal(d.score, 39);
  assert.equal(d.grade, "D");
});
