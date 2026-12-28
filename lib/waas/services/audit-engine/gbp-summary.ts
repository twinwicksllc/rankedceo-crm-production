// lib/waas/services/audit-engine/gbp-summary.ts
//
// Plain-language lines for the Google Business Profile analysis (A3), shared by
// the report page and the PDF so both say the same thing. Type-only imports.

import type { GbpAnalysis, NapStatus } from "./gbp-analysis";

export const NAP_STATUS_LABEL: Record<NapStatus, string> = {
  match: "Consistent with your website",
  partial: "Partly checked, no conflicts found",
  mismatch: "Does not match your website",
  unknown: "Could not be compared",
};

/**
 * Returns true only when Google Business Profile data was actually measured
 * (a Google Maps lookup succeeded and matched the business's listing). Returns
 * false when GBP was not measured, the Maps lookup returned 0 results, or no
 * listing was found/connected.
 */
export function isGbpMeasured(gbp: GbpAnalysis | null | undefined): boolean {
  return Boolean(gbp && gbp.found && gbp.place);
}

const NOT_MEASURED_VALUE = "not measured";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function displayNapValue(value: unknown): string {
  return nonEmptyString(value) ?? NOT_MEASURED_VALUE;
}

/**
 * Honest single-line status for Google Business Profile presence.
 * Matches what was actually measured in the Google Maps /places lookup:
 * never reports "GBP Connected" when Maps was not measured or listing was not found.
 */
export function gbpStatusLabel(gbp: GbpAnalysis | null | undefined): string {
  if (!gbp) return "Not measured in this audit";
  if (!gbp.found || !gbp.place || !isRecord(gbp.place)) {
    const placesChecked = finiteNumber(gbp.places_checked);
    if (placesChecked == null || placesChecked <= 0) {
      return "Could not be measured in this audit";
    }
    return `Not in top ${placesChecked} Maps results`;
  }
  const position = finiteNumber(gbp.place.position);
  return position != null
    ? `Listing found on Google Maps (#${position})`
    : "Listing found on Google Maps";
}

export function gbpSummaryLines(gbp: GbpAnalysis): string[] {
  if (!gbp.found || !gbp.place || !isRecord(gbp.place)) {
    const placesChecked = finiteNumber(gbp.places_checked);
    if (placesChecked == null || placesChecked <= 0) {
      return [
        "Google Business Profile could not be measured in this audit because Google Maps results were unavailable for this search.",
      ];
    }
    const keyword = nonEmptyString(gbp.keyword);
    return [
      keyword
        ? `Your business was not in the top ${placesChecked} Google Maps results for "${keyword}". That does not mean you have no Google Business Profile; Google only showed us the top results for this search.`
        : `Your business was not in the top ${placesChecked} Google Maps results for this search. That does not mean you have no Google Business Profile; Google only showed us the top results for this search.`,
    ];
  }

  const lines: string[] = [];
  const { place } = gbp;
  const placeTitle = nonEmptyString(place.title);
  const placePosition = finiteNumber(place.position);
  const placeCategory = nonEmptyString(place.category);
  const placeDetails: string[] = [];
  if (placePosition != null) placeDetails.push(`#${placePosition}`);
  if (placeCategory) placeDetails.push(placeCategory);
  const detailsSuffix =
    placeDetails.length > 0 ? ` (${placeDetails.join(", ")})` : "";
  lines.push(
    placeTitle
      ? `Listing found: ${placeTitle}${detailsSuffix}.`
      : `Listing found${detailsSuffix}.`,
  );

  const completeness = isRecord(gbp.completeness) ? gbp.completeness : null;
  const completenessScore = completeness ? finiteNumber(completeness.score) : null;
  if (completeness && completenessScore != null) {
    const missing: string[] = Array.isArray(completeness.missing)
      ? (completeness.missing as unknown[]).filter(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      : [];
    lines.push(
      `Profile completeness: ${completenessScore}/100${missing.length > 0 ? `. Missing or weak: ${missing.join(", ")}` : ""}.`,
    );
  }

  if (isRecord(gbp.nap)) {
    const nap = gbp.nap;
    const napStatusLabel =
      typeof nap.status === "string" &&
      Object.prototype.hasOwnProperty.call(NAP_STATUS_LABEL, nap.status)
        ? NAP_STATUS_LABEL[nap.status as NapStatus]
        : NAP_STATUS_LABEL.unknown;
    lines.push(`Name, address and phone: ${napStatusLabel}.`);
    const napSite = isRecord(nap.site) ? nap.site : null;
    const napGbp = isRecord(nap.gbp) ? nap.gbp : null;
    if (nap.phone === "mismatch" && napSite && napGbp) {
      lines.push(
        `Phone on your website: ${displayNapValue(napSite.phone)}. On Google: ${displayNapValue(napGbp.phone)}.`,
      );
    }
    if (nap.address === "mismatch" && napSite && napGbp) {
      lines.push(
        `Address on your website: ${displayNapValue(napSite.address)}. On Google: ${displayNapValue(napGbp.address)}.`,
      );
    }
    if (nap.name === "mismatch" && napSite && napGbp) {
      lines.push(
        `Name on your website: ${displayNapValue(napSite.name)}. On Google: ${displayNapValue(napGbp.name)}.`,
      );
    }
  }

  const gap = isRecord(gbp.review_gap) ? gbp.review_gap : null;
  const gapTargetCount = gap ? finiteNumber(gap.target_count) : null;
  const placeRatingCount = finiteNumber(place.rating_count);
  if (gap && gapTargetCount != null) {
    const gapTargetRating = finiteNumber(gap.target_rating);
    const rating = gapTargetRating != null ? ` (rating ${gapTargetRating})` : "";
    const compMedian = finiteNumber(gap.competitor_median_count);
    const compCompared = finiteNumber(gap.competitors_compared);
    const versus =
      compMedian != null && compCompared != null && compCompared > 0
        ? compCompared === 1
          ? `; the competitor we compared has ${compMedian}`
          : `; the ${compCompared} competitors we compared have a median of ${compMedian}`
        : compMedian != null
          ? `; compared competitors have a median of ${compMedian}`
          : "";
    lines.push(`Google reviews: ${gapTargetCount}${rating}${versus}.`);
  } else if (placeRatingCount != null) {
    const placeRating = finiteNumber(place.rating);
    lines.push(
      `Google reviews: ${placeRatingCount}${placeRating != null ? ` (rating ${placeRating})` : ""}.`,
    );
  }

  return lines;
}
