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

/**
 * Honest single-line status for Google Business Profile presence.
 * Matches what was actually measured in the Google Maps /places lookup:
 * never reports "GBP Connected" when Maps was not measured or listing was not found.
 */
export function gbpStatusLabel(gbp: GbpAnalysis | null | undefined): string {
  if (!gbp) return "Not measured in this audit";
  if (!gbp.found || !gbp.place) {
    if (!gbp.places_checked || gbp.places_checked <= 0) {
      return "Could not be measured in this audit";
    }
    return `Not in top ${gbp.places_checked} Maps results`;
  }
  return `Listing found on Google Maps (#${gbp.place.position})`;
}

export function gbpSummaryLines(gbp: GbpAnalysis): string[] {
  if (!gbp.found || !gbp.place) {
    if (!gbp.places_checked || gbp.places_checked <= 0) {
      return [
        "Google Business Profile could not be measured in this audit because Google Maps results were unavailable for this search.",
      ];
    }
    return [
      `Your business was not in the top ${gbp.places_checked} Google Maps results for "${gbp.keyword}". That does not mean you have no Google Business Profile; Google only showed us the top results for this search.`,
    ];
  }

  const lines: string[] = [];
  const { place } = gbp;
  lines.push(
    `Listing found: ${place.title} (#${place.position}${place.category ? `, ${place.category}` : ""}).`,
  );

  if (gbp.completeness?.score != null) {
    const missing: string[] = Array.isArray(gbp.completeness.missing)
      ? (gbp.completeness.missing as unknown[]).filter(
          (item): item is string => typeof item === "string" && item.length > 0,
        )
      : [];
    lines.push(
      `Profile completeness: ${gbp.completeness.score}/100${missing.length > 0 ? `. Missing or weak: ${missing.join(", ")}` : ""}.`,
    );
  }

  if (gbp.nap) {
    lines.push(`Name, address and phone: ${NAP_STATUS_LABEL[gbp.nap.status]}.`);
    if (gbp.nap.phone === "mismatch" && gbp.nap.site && gbp.nap.gbp) {
      lines.push(
        `Phone on your website: ${gbp.nap.site.phone}. On Google: ${gbp.nap.gbp.phone}.`,
      );
    }
    if (gbp.nap.address === "mismatch" && gbp.nap.site && gbp.nap.gbp) {
      lines.push(
        `Address on your website: ${gbp.nap.site.address}. On Google: ${gbp.nap.gbp.address}.`,
      );
    }
    if (gbp.nap.name === "mismatch" && gbp.nap.site && gbp.nap.gbp) {
      lines.push(
        `Name on your website: ${gbp.nap.site.name}. On Google: ${gbp.nap.gbp.name}.`,
      );
    }
  }

  const gap = gbp.review_gap;
  if (gap && gap.target_count != null) {
    const rating = gap.target_rating != null ? ` (rating ${gap.target_rating})` : "";
    const versus =
      gap.competitor_median_count != null
        ? gap.competitors_compared === 1
          ? `; the competitor we compared has ${gap.competitor_median_count}`
          : `; the ${gap.competitors_compared} competitors we compared have a median of ${gap.competitor_median_count}`
        : "";
    lines.push(`Google reviews: ${gap.target_count}${rating}${versus}.`);
  } else if (place.rating_count != null) {
    lines.push(
      `Google reviews: ${place.rating_count}${place.rating != null ? ` (rating ${place.rating})` : ""}.`,
    );
  }

  return lines;
}
