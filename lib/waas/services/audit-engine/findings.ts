// Pure helpers for audit "opportunities" (A8): one impact vocabulary, an
// effort estimate, a ranking, and readable labels. Type-only imports, so the
// engine, the report page (client), the PDF route and the onboarding pre-fill
// can all use it.
import type { AuditOpportunity, AuditOpportunityImpact } from "../../types";

export type AuditOpportunityEffort = "low" | "medium" | "high";

/**
 * Per-source caps, kept from before ranking existed so that one source (for
 * example PageSpeed) cannot crowd the others out. 3 + 2 + 3 = 8, which is also
 * how many the PDF shows.
 */
export const MAX_MISSING_KEYWORD_OPPORTUNITIES = 3;
export const MAX_SPEED_OPPORTUNITIES = 2;
export const MAX_ON_PAGE_OPPORTUNITIES = 3;
export const MAX_GBP_OPPORTUNITIES = 3;

/**
 * The engine mixes two severity vocabularies: critical/warning/info (PageSpeed,
 * on-page severity, gap analysis) and high/medium/low (on-page impact, which is
 * what the report UI renders). Everything is mapped to high/medium/low here.
 * Anything unrecognised is "low". Audits stored before this fix hold
 * critical/warning/info in `estimated_impact`, so readers call this too.
 */
export function normalizeImpact(value: unknown): AuditOpportunityImpact {
  switch (value) {
    case "high":
    case "critical":
      return "high";
    case "medium":
    case "warning":
      return "medium";
    default:
      return "low";
  }
}

// Effort is an estimate made from what the fix involves, not a measurement.
const LOW_EFFORT_IDS = new Set([
  "on_page_missing_title",
  "on_page_title_length",
  "on_page_missing_meta_description",
  "on_page_meta_description_length",
  "on_page_missing_h1",
  "on_page_multiple_h1",
  "on_page_missing_canonical",
  "on_page_missing_lang",
  "on_page_missing_viewport",
  "on_page_noindex",
  "on_page_robots_disallow_all",
  "on_page_missing_robots_txt",
  "on_page_missing_sitemap",
  "on_page_pages_noindex",
]);
const HIGH_EFFORT_IDS = new Set([
  "on_page_no_service_pages",
  "on_page_no_location_pages",
]);

/**
 * Effort to fix, by finding id. A tag or a setting is low; schema, copy and
 * several pages are medium; new pages are high. PageSpeed ids (images,
 * scripts, hosting) are high because they usually need a developer. Other
 * on-page ids and missing keywords default to medium.
 */
export function effortForType(type: string): AuditOpportunityEffort {
  if (LOW_EFFORT_IDS.has(type)) return "low";
  // Google Business Profile findings (A3): fixing details is quick, earning
  // reviews or getting into the map results takes sustained work.
  if (type === "nap_mismatch" || type === "gbp_incomplete") return "low";
  if (type === "review_gap" || type === "gbp_not_found") return "medium";
  if (HIGH_EFFORT_IDS.has(type)) return "high";
  if (type === "missing_keyword" || type.startsWith("on_page_")) {
    return "medium";
  }
  return "high";
}

export const EFFORT_LABEL: Record<AuditOpportunityEffort, string> = {
  low: "Quick fix",
  medium: "Some work",
  high: "Bigger project",
};

const IMPACT_ORDER: Record<AuditOpportunityImpact, number> = {
  high: 0,
  medium: 1,
  low: 2,
};
const EFFORT_ORDER: Record<AuditOpportunityEffort, number> = {
  low: 0,
  medium: 1,
  high: 2,
};

/**
 * Highest impact first; within the same impact, least effort first (quick
 * wins); ties keep their original order. Returns new objects with a
 * normalised `estimated_impact` and an `effort`; the input is not changed.
 */
export function rankOpportunities<T extends AuditOpportunity>(
  items: readonly T[],
): Array<T & { effort: AuditOpportunityEffort }> {
  return items
    .map((item, index) => ({
      item: {
        ...item,
        estimated_impact: normalizeImpact(item.estimated_impact),
        effort: effortForType(item.type),
      },
      index,
    }))
    .sort(
      (a, b) =>
        IMPACT_ORDER[a.item.estimated_impact] -
          IMPACT_ORDER[b.item.estimated_impact] ||
        EFFORT_ORDER[a.item.effort] - EFFORT_ORDER[b.item.effort] ||
        a.index - b.index,
    )
    .map((entry) => entry.item);
}

export interface OpportunityInputs {
  missingKeywords: ReadonlyArray<{ description: string; impact: string }>;
  speed: ReadonlyArray<{
    id: string;
    title: string;
    savings_ms: number;
    impact: string;
  }>;
  /** Google Business Profile findings (A3); optional so older callers still work. */
  gbp?: ReadonlyArray<{
    id: string;
    title: string;
    fix: string;
    impact: string;
  }>;
  /**
   * Whether Google Business Profile data was actually measured/connected.
   * When explicitly false, GBP-dependent recommendations are suppressed so
   * unmeasured audits never imply GBP findings.
   */
  gbpMeasured?: boolean | null;
  onPage: ReadonlyArray<{
    id: string;
    title: string;
    fix: string;
    severity: string;
    impact: string;
  }>;
  /**
   * Explicit homepage meta-description presence evidence from the on-page crawl.
   * When true, contradictory missing-meta-description findings from Lighthouse
   * or stale sources are suppressed.
   */
  homepageHasMetaDescription?: boolean | null;
}

/**
 * Return true if a finding/diagnostic/opportunity claims the page is missing
 * a meta description (either from the on-page crawl or Lighthouse).
 */
export function isMissingMetaDescriptionFinding(
  type: string | undefined,
  description?: string | undefined,
): boolean {
  const normalizedType = (type ?? "").toLowerCase().replace(/[_\s-]+/g, "-");
  if (normalizedType === "on-page-missing-meta-description") return true;
  if (normalizedType === "meta-description") {
    const desc = (description ?? "").toLowerCase();
    return (
      desc.includes("no meta description") ||
      desc.includes("missing meta description") ||
      desc.includes("does not have a meta description") ||
      desc.length === 0
    );
  }
  const desc = (description ?? "").toLowerCase();
  return (
    desc.includes("no meta description found") ||
    desc.includes("missing meta description") ||
    desc.includes("does not have a meta description")
  );
}

/**
 * Determine homepage meta-description presence from an on-page crawl result.
 * Returns true if confirmed present, false if confirmed missing, or null if
 * the homepage was not crawled.
 */
export function detectHomepageMetaDescriptionPresence(
  onPage: {
    pagesCrawled?: number;
    findings?: ReadonlyArray<{ id?: string }>;
    pages?: ReadonlyArray<{
      meta_description?: string | null;
      metaDescription?: string | null;
    }>;
  } | null | undefined,
): boolean | null {
  if (!onPage) return null;

  // Prefer explicit page-level crawl data (`AuditOnPage.pages[].meta_description`)
  // when available.
  if (Array.isArray(onPage.pages) && onPage.pages.length > 0) {
    const home = onPage.pages[0];
    const meta = home?.meta_description ?? home?.metaDescription;
    if (typeof meta === "string") {
      return meta.trim().length > 0;
    }
    if (meta === null) {
      return false;
    }
  }

  const findings = Array.isArray(onPage.findings) ? onPage.findings : [];
  if (findings.some((f) => f.id === "on_page_meta_description_length")) {
    return true;
  }
  if (findings.some((f) => f.id === "on_page_missing_meta_description")) {
    return false;
  }
  if (typeof onPage.pagesCrawled === "number" && onPage.pagesCrawled > 0) {
    return true;
  }
  return null;
}

/**
 * Determine from a stored audit report whether the real on-page crawl
 * confirmed a homepage meta description exists. Reads the fields the engine
 * actually persists (`provider_meta.on_page_homepage_has_meta_description`,
 * `on_page.pages[].meta_description`, and `on_page_meta_description_length`).
 */
export function hasPersistedHomepageMetaDescription(
  report: {
    provider_meta?: Record<string, unknown> | null;
    on_page?: {
      pages?: ReadonlyArray<{
        meta_description?: string | null;
        metaDescription?: string | null;
      }> | null;
    } | null;
    opportunities?: ReadonlyArray<{ type?: string }> | null;
    technical_issues?: ReadonlyArray<{ type?: string }> | null;
  } | null | undefined,
): boolean {
  if (!report) return false;

  const metaFlag = report.provider_meta?.on_page_homepage_has_meta_description;
  if (typeof metaFlag === "boolean") {
    return metaFlag;
  }

  const pages = report.on_page?.pages;
  if (Array.isArray(pages) && pages.length > 0) {
    const home = pages[0];
    const meta = home?.meta_description ?? home?.metaDescription;
    if (typeof meta === "string" && meta.trim().length > 0) {
      return true;
    }
  }

  const hasLengthFinding = (
    items: ReadonlyArray<{ type?: string }> | null | undefined,
  ): boolean =>
    Array.isArray(items) &&
    items.some((item) => item.type === "on_page_meta_description_length");

  return (
    hasLengthFinding(report.opportunities) ||
    hasLengthFinding(report.technical_issues)
  );
}

const GBP_FINDING_TYPES = new Set([
  "gbp-not-found",
  "gbp-incomplete",
  "nap-mismatch",
  "review-gap",
  "google-business-profile",
]);

/**
 * Return true if a finding/issue/opportunity depends on Google Business Profile
 * (GBP) data or recommends GBP actions. Used to suppress GBP-dependent
 * recommendations when GBP was not measured or no listing was connected.
 */
export function isGbpDependentFinding(
  type: string | undefined,
  description?: string | undefined,
): boolean {
  const normalizedType = (type ?? "")
    .toLowerCase()
    .replace(/[_\s-]+/g, "-")
    .trim();
  if (
    GBP_FINDING_TYPES.has(normalizedType) ||
    normalizedType.startsWith("gbp-") ||
    normalizedType.includes("-gbp-") ||
    normalizedType.endsWith("-gbp") ||
    normalizedType.startsWith("google-business-profile")
  ) {
    return true;
  }
  const desc = (description ?? "").toLowerCase();
  return (
    desc.includes("google business profile") ||
    desc.includes("google my business") ||
    /\bgbp\b/.test(desc)
  );
}

/**
 * Suppresses GBP-dependent findings when GBP was not measured/connected.
 * When `gbpMeasured` is true, returns a shallow copy of the original list.
 */
export function filterUnmeasuredGbpFindings<
  T extends { type?: string; description?: string },
>(items: readonly T[] | null | undefined, gbpMeasured: boolean): T[] {
  if (!Array.isArray(items)) return [];
  if (gbpMeasured) return [...items];
  return items.filter(
    (item) => !isGbpDependentFinding(item.type, item.description),
  );
}

/**
 * Takes the first N of each source (callers pass them best-first), pools them,
 * and ranks the pool by impact then effort. On-page "info" findings are not
 * opportunities.
 */
export function buildOpportunities(
  input: OpportunityInputs,
): Array<AuditOpportunity & { effort: AuditOpportunityEffort }> {
  // Reconcile contradictory meta-description findings: if the real crawl found
  // a meta description (explicitly or via length finding), drop any stale or
  // Lighthouse "missing meta description" finding so web report and PDF agree.
  const hasPresentMetaDescription =
    input.homepageHasMetaDescription === true ||
    input.onPage.some((f) => f.id === "on_page_meta_description_length");
  const reconciledOnPage = hasPresentMetaDescription
    ? input.onPage.filter((f) => f.id !== "on_page_missing_meta_description")
    : input.onPage;
  const reconciledSpeed = hasPresentMetaDescription
    ? input.speed.filter(
        (o) => !isMissingMetaDescriptionFinding(o.id, o.title),
      )
    : input.speed;
  const suppressGbp = input.gbpMeasured === false;
  const reconciledGbp = suppressGbp ? [] : (input.gbp ?? []);

  const pool: AuditOpportunity[] = [
    ...input.missingKeywords
      .slice(0, MAX_MISSING_KEYWORD_OPPORTUNITIES)
      .map((g) => ({
      type: "missing_keyword",
      description: g.description,
      estimated_impact: normalizeImpact(g.impact),
    })),
    ...reconciledSpeed.slice(0, MAX_SPEED_OPPORTUNITIES).map((o) => ({
      type: o.id,
      description: `${o.title} (saves ~${Math.round(o.savings_ms / 100) / 10}s)`,
      estimated_impact: normalizeImpact(o.impact),
    })),
    ...reconciledGbp.slice(0, MAX_GBP_OPPORTUNITIES).map((f) => ({
      type: f.id,
      description: `${f.title}. ${f.fix}`,
      estimated_impact: normalizeImpact(f.impact),
    })),
    ...reconciledOnPage
      .filter((f) => f.severity !== "info")
      .slice(0, MAX_ON_PAGE_OPPORTUNITIES)
      .map((f) => ({
        type: f.id,
        description: `${f.title}. ${f.fix}`,
        estimated_impact: normalizeImpact(f.impact),
      })),
  ];
  const filteredPool = suppressGbp
    ? filterUnmeasuredGbpFindings(pool, false)
    : pool;
  return rankOpportunities(filteredPool);
}

/**
 * The onboarding tagline suggestion built from the top high-impact
 * opportunities, or null when there are none. Reads the top two after ranking,
 * so stored audits with the old impact vocabulary work too.
 */
export function taglineFromOpportunities(
  opportunities: readonly AuditOpportunity[] | null | undefined,
  options?: { gbpMeasured?: boolean },
): string | null {
  if (!Array.isArray(opportunities)) return null;
  const eligible =
    options?.gbpMeasured === false
      ? filterUnmeasuredGbpFindings(opportunities, false)
      : opportunities;
  const phrases = rankOpportunities(eligible)
    .slice(0, 2)
    .filter((o) => o.type && o.estimated_impact === "high")
    .map((o) => humanizeFindingType(o.type));
  if (phrases.length === 0) return null;
  return `Improving ${phrases.join(" and ").toLowerCase()} for better performance.`;
}

/** "on_page_missing_title" -> "missing title"; for text shown to people. */
export function humanizeFindingType(type: string): string {
  return type
    .replace(/^on_page_/, "")
    .replace(/[_-]+/g, " ")
    .trim();
}
