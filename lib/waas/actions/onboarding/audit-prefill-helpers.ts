// =============================================================================
// Pure helpers for audit -> onboarding pre-fill & cross-contamination guards.
// Kept separate from the `"use server"` file (`audit.ts`) because Next.js
// Server Action modules may only export async functions.
// =============================================================================

import type { AuditReportData } from "@/lib/waas/types";

const US_STATE_ABBR: Record<string, string> = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  "district of columbia": "DC",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
};

const VALID_STATE_CODES = new Set(Object.values(US_STATE_ABBR));

const NON_CITY_AREA_PATTERN =
  /\b(county|parish|borough|metro|metropolitan|area|region|district|statewide|nationwide|tri-state|chicagoland|greater)\b/i;

const BUSINESS_STOP_WORDS = new Set([
  "the",
  "and",
  "of",
  "llc",
  "inc",
  "co",
  "corp",
  "corporation",
  "company",
  "ltd",
  "lp",
  "llp",
  "pllc",
  "pc",
  "services",
  "service",
  "solutions",
  "group",
  "enterprises",
  "pros",
  "pro",
]);

export function normalizeStateCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  // Strip trailing ZIP codes (e.g. "IL 60046" or "IL 60046-1234")
  const cleaned = raw
    .trim()
    .replace(/\s+\d{5}(?:-\d{4})?$/, "")
    .replace(/\.+$/, "")
    .trim();
  if (!cleaned) return null;

  const upper = cleaned.toUpperCase();
  if (VALID_STATE_CODES.has(upper)) return upper;

  const fromName = US_STATE_ABBR[cleaned.toLowerCase()];
  if (fromName) return fromName;

  return null;
}

export function isValidCityName(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (trimmed.length < 2) return false;
  if (NON_CITY_AREA_PATTERN.test(trimmed)) return false;
  // Reject bare ZIP codes or street-number-only fragments
  if (/^\d+$/.test(trimmed)) return false;
  return true;
}

/**
 * Parse a location string into `{ city, state }`.
 * Supports:
 *   - "Lake Villa, IL"
 *   - "Lake Villa, Illinois"
 *   - "123 Main St, Lake Villa, IL 60046"
 *   - "123 Main St, Lake Villa, IL 60046, USA"
 * Rejects county/metro/region names (e.g. "Lake County") from `city` while
 * still allowing a valid 2-letter state code to be extracted.
 */
export function parseLocationString(location: string | null | undefined): {
  city: string | null;
  state: string | null;
} {
  if (!location) return { city: null, state: null };

  const parts = location
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { city: null, state: null };

  // Drop trailing country segment ("USA", "United States", "US")
  const lastLower = parts[parts.length - 1].toLowerCase();
  if (
    parts.length >= 2 &&
    (lastLower === "usa" ||
      lastLower === "us" ||
      lastLower === "united states")
  ) {
    parts.pop();
  }

  if (parts.length === 1) {
    const only = parts[0];
    const asState = normalizeStateCode(only);
    if (asState) return { city: null, state: asState };
    return { city: isValidCityName(only) ? only : null, state: null };
  }

  // For 2+ parts ("City, ST" or "Street, City, ST ZIP"): the last two parts
  // are City and State(+ZIP).
  const stateRaw = parts[parts.length - 1];
  const cityRaw = parts[parts.length - 2];

  const state = normalizeStateCode(stateRaw);
  const city = isValidCityName(cityRaw) ? cityRaw : null;

  return { city, state };
}

function cleanExactBusinessName(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.trim().replace(/\s+/g, " ");
  return cleaned.length >= 2 ? cleaned : null;
}

export function businessNameFromTargetUrl(
  targetUrl?: string | null,
): string | null {
  if (!targetUrl) return null;

  try {
    const raw = targetUrl.includes("://") ? targetUrl : `https://${targetUrl}`;
    const hostname = new URL(raw).hostname.replace(/^www\./, "");
    const base = hostname.split(".")[0] ?? "";
    if (!base) return null;

    const cleaned = base
      .replace(/[-_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    if (cleaned.length < 2) return null;
    return cleaned
      .split(" ")
      .map((word) =>
        word.length <= 3 && word === word.toUpperCase()
          ? word
          : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
      )
      .join(" ");
  } catch {
    return null;
  }
}

type ExtendedAuditReport = AuditReportData & {
  local_pack?: {
    target?: { title?: string | null } | null;
  } | null;
};

/**
 * Resolve the audited business's exact name without truncating or mangling
 * casing. Prefers explicit company name, then exact site NAP / GBP listing
 * title, then local-pack target title, and only falls back to the domain name
 * when no real business name was recorded.
 */
export function resolveBusinessNameFromAudit(opts: {
  requestorCompany?: string | null;
  targetUrl?: string | null;
  report?: AuditReportData | null;
}): string | null {
  const fromCompany = cleanExactBusinessName(opts.requestorCompany);
  if (fromCompany) return fromCompany;

  const report = opts.report as ExtendedAuditReport | null | undefined;
  if (report?.gbp?.found) {
    const fromSiteNap = cleanExactBusinessName(report.gbp.nap?.site?.name);
    if (fromSiteNap) return fromSiteNap;

    const fromGbpPlace = cleanExactBusinessName(report.gbp.place?.title);
    if (fromGbpPlace) return fromGbpPlace;
  }

  const fromLocalPack = cleanExactBusinessName(report?.local_pack?.target?.title);
  if (fromLocalPack) return fromLocalPack;

  return businessNameFromTargetUrl(opts.targetUrl);
}

/**
 * Resolve exact city and 2-letter state for the audited business.
 * Prefers the business's own address (site NAP / GBP address) and the audit's
 * resolved `location_detected` over broad keyword-detected areas, and rejects
 * county/metro/region names as city values.
 */
export function resolveLocationFromAudit(opts: {
  locationDetected?: string | null;
  report?: AuditReportData | null;
}): { city: string | null; state: string | null } {
  const report = opts.report;
  const candidates: Array<string | null | undefined> = [
    report?.gbp?.found ? report.gbp.nap?.site?.address : null,
    report?.gbp?.found ? report.gbp.place?.address : null,
    opts.locationDetected,
    report?.provider_meta?.keyword_detected_location,
  ];

  let city: string | null = null;
  let state: string | null = null;

  for (const candidate of candidates) {
    if (!candidate) continue;
    const parsed = parseLocationString(candidate);
    if (!city && parsed.city) city = parsed.city;
    if (!state && parsed.state) state = parsed.state;
    if (city && state) break;
  }

  return { city, state };
}

function significantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !BUSINESS_STOP_WORDS.has(t));
}

function domainSlug(targetUrl: string | null | undefined): string {
  if (!targetUrl) return "";
  try {
    const raw = targetUrl.includes("://") ? targetUrl : `https://${targetUrl}`;
    const host = new URL(raw).hostname.replace(/^www\./, "");
    return (host.split(".")[0] ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  } catch {
    return "";
  }
}

/**
 * Decide whether the business name entered during onboarding refers to the
 * same business as the audit record. Used to prevent an audited business's
 * keywords, competitors, and metadata from contaminating a different
 * business's onboarding.
 */
export function isSameBusinessAsAudit(
  enteredName: string | null | undefined,
  audit: {
    auditedName?: string | null;
    targetUrl?: string | null;
  },
): boolean {
  const entered = cleanExactBusinessName(enteredName);
  if (!entered) return false;

  const auditedName = cleanExactBusinessName(audit.auditedName);
  const slug = domainSlug(audit.targetUrl);
  if (!auditedName && !slug) return true;

  const enteredTokens = significantTokens(entered);
  const enteredJoined = enteredTokens.join("");

  if (auditedName) {
    const auditedTokens = significantTokens(auditedName);
    const auditedJoined = auditedTokens.join("");

    if (enteredJoined && auditedJoined) {
      if (
        enteredJoined === auditedJoined ||
        (Math.min(enteredJoined.length, auditedJoined.length) >= 5 &&
          (enteredJoined.includes(auditedJoined) ||
            auditedJoined.includes(enteredJoined)))
      ) {
        return true;
      }
      const setA = new Set(enteredTokens);
      const setB = new Set(auditedTokens);
      const [small, large] =
        setA.size <= setB.size ? [setA, setB] : [setB, setA];
      let shared = 0;
      for (const t of small) if (large.has(t)) shared += 1;
      if (small.size > 0 && shared / small.size >= 0.6) {
        return true;
      }
    }
  }

  if (slug.length >= 4 && enteredJoined.length >= 4) {
    if (enteredJoined.includes(slug) || slug.includes(enteredJoined)) {
      return true;
    }
  }

  return false;
}
