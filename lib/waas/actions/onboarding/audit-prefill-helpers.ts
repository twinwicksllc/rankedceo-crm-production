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

const LEGAL_SUFFIX_WORDS = new Set([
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
]);

const BUSINESS_STOP_WORDS = new Set([
  "the",
  "and",
  "of",
  ...LEGAL_SUFFIX_WORDS,
  "services",
  "service",
  "solutions",
  "group",
  "enterprises",
  "pros",
  "pro",
]);

const GEOGRAPHIC_WORDS = new Set([
  ...Object.keys(US_STATE_ABBR).flatMap((name) => name.split(" ")),
  ...Object.values(US_STATE_ABBR).map((code) => code.toLowerCase()),
  "north",
  "south",
  "east",
  "west",
  "northern",
  "southern",
  "eastern",
  "western",
  "central",
  "midwest",
  "northeast",
  "northwest",
  "southeast",
  "southwest",
  "greater",
  "metro",
  "metropolitan",
  "tri",
  "state",
  "downtown",
  "uptown",
  "lake",
  "lakes",
  "villa",
  "city",
  "town",
  "village",
  "county",
  "parish",
  "borough",
  "park",
  "hill",
  "hills",
  "heights",
  "valley",
  "spring",
  "springs",
  "fall",
  "falls",
  "shore",
  "shores",
  "bay",
  "harbor",
  "beach",
  "point",
  "grove",
  "woods",
  "forest",
  "creek",
  "river",
  "ridge",
  "meadow",
  "meadows",
  "garden",
  "gardens",
  "estates",
  "plains",
  "island",
  "coast",
  "area",
  "region",
  "district",
  "chicagoland",
]);

const GENERIC_TRADE_WORDS = new Set([
  "plumbing",
  "plumber",
  "plumbers",
  "hvac",
  "heating",
  "cooling",
  "air",
  "conditioning",
  "mechanical",
  "electrical",
  "electric",
  "electrician",
  "electricians",
  "roofing",
  "roofer",
  "roofers",
  "landscaping",
  "landscaper",
  "lawn",
  "tree",
  "pest",
  "exterminator",
  "cleaning",
  "cleaners",
  "painting",
  "painter",
  "painters",
  "flooring",
  "contractor",
  "contractors",
  "contracting",
  "construction",
  "concrete",
  "masonry",
  "garage",
  "door",
  "doors",
  "locksmith",
  "pool",
  "spa",
  "dental",
  "dentist",
  "dentistry",
  "orthodontics",
  "legal",
  "law",
  "attorney",
  "attorneys",
  "lawyer",
  "lawyers",
  "digital",
  "marketing",
  "web",
  "design",
  "agency",
  "consulting",
  "auto",
  "automotive",
  "repair",
  "repairs",
  "maintenance",
  "restoration",
  "remodeling",
  "solar",
  "fencing",
  "moving",
  "movers",
  "handyman",
  "home",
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
  // Reject bare 2-letter US state codes (e.g. "IL") being misread as a city
  if (trimmed.length === 2 && VALID_STATE_CODES.has(trimmed.toUpperCase())) {
    return false;
  }
  return true;
}

/**
 * Parse a location string into `{ city, state }`.
 * Supports:
 *   - "Lake Villa, IL"
 *   - "Lake Villa, Illinois"
 *   - "123 Main St, Lake Villa, IL 60046"
 *   - "123 Main St, Lake Villa, IL 60046, USA"
 *   - "123 Main St, Lake Villa, IL, 60046"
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

  // Drop standalone trailing ZIP segment when preceded by a recognized state
  // (e.g. "123 Main St, Lake Villa, IL, 60046" or "Lake Villa, Illinois, 60046-1234").
  if (
    parts.length >= 2 &&
    /^\d{5}(?:-\d{4})?$/.test(parts[parts.length - 1]) &&
    normalizeStateCode(parts[parts.length - 2]) !== null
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

function normalizeLegalCore(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 0 && !LEGAL_SUFFIX_WORDS.has(t))
    .join(" ")
    .trim();
}

function extractLocationTokens(location: string | null | undefined): Set<string> {
  const tokens = new Set<string>();
  if (!location) return tokens;
  for (const token of location
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)) {
    if (token.length > 1) tokens.add(token);
  }
  return tokens;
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
    location?: string | null;
  },
): boolean {
  const entered = cleanExactBusinessName(enteredName);
  if (!entered) return false;

  const auditedName = cleanExactBusinessName(audit.auditedName);
  const slug = domainSlug(audit.targetUrl);
  if (!auditedName && !slug) return true;

  // Check exact case-insensitive equality (and legal-suffix-only variants)
  // BEFORE fuzzy token filtering so short/initialed names like "A & B LLC"
  // still match the audited business itself.
  if (auditedName) {
    if (entered.toLowerCase() === auditedName.toLowerCase()) {
      return true;
    }
    const enteredCore = normalizeLegalCore(entered);
    const auditedCore = normalizeLegalCore(auditedName);
    if (enteredCore && enteredCore === auditedCore) {
      return true;
    }
  }

  const locationTokens = extractLocationTokens(audit.location);
  const isGeoToken = (t: string) =>
    locationTokens.has(t) || GEOGRAPHIC_WORDS.has(t);

  const enteredTokens = significantTokens(entered);
  const enteredJoined = enteredTokens.join("");
  let auditedHasConflictingTokens = false;

  if (auditedName) {
    const auditedTokens = significantTokens(auditedName);
    const auditedJoined = auditedTokens.join("");

    if (enteredJoined && auditedJoined) {
      if (enteredJoined === auditedJoined) {
        return true;
      }

      const setA = new Set(enteredTokens);
      const setB = new Set(auditedTokens);
      const onlyInEntered = [...setA].filter((t) => !setB.has(t));
      const onlyInAudited = [...setB].filter((t) => !setA.has(t));

      if (onlyInEntered.length > 0 && onlyInAudited.length > 0) {
        // Divergent tokens on both sides (e.g. "Lake Villa Plumbing" vs
        // "Lake Villa HVAC"): never treat shared geographic/city tokens as a match.
        auditedHasConflictingTokens = true;
      } else {
        // Strict subset variant (e.g. "Twin Wicks" vs "Twin Wicks Digital Solutions",
        // or "Lake Villa Plumbing" vs "Lake Villa Plumbing & Heating").
        const shared = [...setA].filter((t) => setB.has(t));
        const sharedNonGeo = shared.filter((t) => !isGeoToken(t));
        const sharedBrand = sharedNonGeo.filter(
          (t) => !GENERIC_TRADE_WORDS.has(t),
        );

        if (
          sharedBrand.length > 0 ||
          (sharedNonGeo.length > 0 && shared.length >= 2)
        ) {
          return true;
        }
      }

      // Allow unspaced brand variants (e.g. "TwinWicks" vs "Twin Wicks Digital Solutions")
      // only when the shorter form is not purely geographic or a bare trade word.
      const shorterJoined =
        enteredJoined.length <= auditedJoined.length
          ? enteredJoined
          : auditedJoined;
      const shorterTokens =
        enteredJoined.length <= auditedJoined.length
          ? enteredTokens
          : auditedTokens;
      const shorterHasNonGeo = shorterTokens.some((t) => !isGeoToken(t));
      const shorterHasBrand = shorterTokens.some(
        (t) => !isGeoToken(t) && !GENERIC_TRADE_WORDS.has(t),
      );
      if (
        shorterJoined.length >= 5 &&
        (enteredJoined.includes(auditedJoined) ||
          auditedJoined.includes(enteredJoined)) &&
        shorterHasNonGeo &&
        (shorterHasBrand || shorterTokens.length >= 2)
      ) {
        return true;
      }
    }
  }

  // Fallback to domain slug only when auditedName did not establish a conflict
  // and the entered name contains non-geographic identity tokens.
  if (
    !auditedHasConflictingTokens &&
    slug.length >= 4 &&
    enteredJoined.length >= 4
  ) {
    const enteredHasNonGeo = enteredTokens.some((t) => !isGeoToken(t));
    const enteredHasBrand = enteredTokens.some(
      (t) => !isGeoToken(t) && !GENERIC_TRADE_WORDS.has(t),
    );
    if (
      enteredHasNonGeo &&
      (enteredHasBrand || enteredTokens.length >= 2) &&
      (enteredJoined === slug ||
        enteredJoined.includes(slug) ||
        slug.includes(enteredJoined))
    ) {
      return true;
    }
  }

  return false;
}
