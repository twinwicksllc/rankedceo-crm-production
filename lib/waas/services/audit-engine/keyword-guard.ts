// =============================================================================
// lib/waas/services/audit-engine/keyword-guard.ts
//
// Code-side industry sanity guard for audit keywords returned by
// generateIndustryKeywordPlan(). Prevents off-industry trade keywords (e.g.
// HVAC keywords leaking into a digital-services or plumbing audit via AI
// hallucination or a hardcoded trade fallback) from reaching search rankings,
// local-pack lookups, and the final audit report.
// =============================================================================

export type TradeBucket =
  | "hvac"
  | "plumbing"
  | "roofing"
  | "electrical"
  | "dental"
  | "legal"
  | "landscaping"
  | "pest_control";

const TRADE_PATTERNS: Record<TradeBucket, RegExp[]> = {
  hvac: [
    /\bhvac\b/i,
    /\bair\s+conditioning\b/i,
    /\ba\/?c\s+(?:repair|install|installation|service|replacement|tune[\s-]?up|maintenance)\b/i,
    /\bfurnace\b/i,
    /\bheat\s+pump\b/i,
    /\bheating\s+(?:and|&)\s+cooling\b/i,
    /\bduct\s*(?:work|cleaning)\b/i,
  ],
  plumbing: [
    /\bplumb(?:er|ing)\b/i,
    /\bdrain\s+cleaning\b/i,
    /\bwater\s+heater\b/i,
    /\bsewer\s+(?:line|repair|cleaning)\b/i,
    /\bpipe\s+repair\b/i,
  ],
  roofing: [
    /\broof(?:er|ing)\b/i,
    /\broof\s+(?:repair|replacement|inspection|installation)\b/i,
    /\bshingle\s+(?:repair|replacement)\b/i,
  ],
  electrical: [
    /\belectrician\b/i,
    /\belectrical\s+(?:repair|service|contractor|panel)\b/i,
    /\bpanel\s+upgrade\b/i,
  ],
  dental: [
    /\bdentist\b/i,
    /\bdental\b/i,
    /\borthodontist\b/i,
    /\broot\s+canal\b/i,
  ],
  legal: [
    /\battorney\b/i,
    /\blaw\s+firm\b/i,
    /\blawyer\b/i,
    /\bpersonal\s+injury\b/i,
  ],
  landscaping: [
    /\blandscap(?:er|ing)\b/i,
    /\blawn\s+care\b/i,
    /\btree\s+removal\b/i,
  ],
  pest_control: [
    /\bpest\s+control\b/i,
    /\bexterminator\b/i,
    /\btermite\s+(?:control|treatment)\b/i,
  ],
};

const TRADE_DISPLAY_LABEL: Record<TradeBucket, string> = {
  hvac: "hvac services",
  plumbing: "plumbing services",
  roofing: "roofing services",
  electrical: "electrical services",
  dental: "dental clinic",
  legal: "law firm",
  landscaping: "landscaping services",
  pest_control: "pest control",
};

const GENERIC_INDUSTRY_LABELS = new Set([
  "general",
  "other",
  "unknown",
  "local business",
  "business",
  "services",
  "service",
]);

const BROAD_HOME_UMBRELLA_PATTERN =
  /\b(home\s+services?|general\s+contract(?:or|ing)|property\s+maintenance|facility\s+maintenance|handyman|mechanical\s+contract(?:or|ing)|building\s+maintenance)\b/i;

const INDUSTRY_LABEL_PATTERNS: Record<TradeBucket, RegExp[]> = {
  hvac: [
    /\bhvac\b/i,
    /\bheating\b/i,
    /\bcooling\b/i,
    /\bair\s+conditioning\b/i,
    /\bclimate\s+control\b/i,
    /\bfurnace\b/i,
    /\brefrigeration\b/i,
  ],
  plumbing: [
    /\bplumb(?:er|ing)\b/i,
    /\bdrain(?:s|\s+cleaning)?\b/i,
    /\bsewer\b/i,
    /\bwater\s+heater\b/i,
  ],
  roofing: [/\broof(?:er|ing)?\b/i, /\bgutter(?:s)?\b/i],
  electrical: [
    /\belectric(?:al|ian|s)?\b/i,
    /\bwiring\b/i,
    /\blighting\b/i,
  ],
  dental: [
    /\bdent(?:al|ist|istry)\b/i,
    /\borthodont(?:ics|ist|y)\b/i,
    /\bendodont(?:ics|ist)\b/i,
    /\bperiodont(?:ics|ist)\b/i,
    /\boral\s+surgery\b/i,
  ],
  legal: [
    /\blegal(?:\s+services?)?\b/i,
    /\blaw(?:\s+(?:firm|office|practice|group|services?))?\b/i,
    /\battorney(?:s)?\b/i,
    /\blawyer(?:s)?\b/i,
    /\blitigation\b/i,
  ],
  landscaping: [
    /\blandscap(?:e|er|ing)\b/i,
    /\blawn(?:\s+(?:care|service|maintenance))?\b/i,
    /\btree(?:\s+(?:service|services|care|removal|trimming|pruning))?\b/i,
    /\barborist\b/i,
    /\bhardscap(?:e|ing)\b/i,
    /\birrigation\b/i,
    /\byard\s+(?:care|work|maintenance)\b/i,
  ],
  pest_control: [
    /\bpest(?:\s+(?:control|management|services?))?\b/i,
    /\bexterminat(?:or|ion)\b/i,
    /\btermite\b/i,
    /\bwildlife\s+(?:control|removal)\b/i,
  ],
};

export function detectTradeBuckets(text: string): Set<TradeBucket> {
  const buckets = new Set<TradeBucket>();
  if (!text) return buckets;
  for (const [bucket, patterns] of Object.entries(TRADE_PATTERNS) as Array<
    [TradeBucket, RegExp[]]
  >) {
    if (patterns.some((re) => re.test(text))) {
      buckets.add(bucket);
    }
  }
  return buckets;
}

/**
 * Match industry labels and aliases (e.g. "Electrical", "Legal Services",
 * "Dentistry", "Tree Service") to their trade bucket(s) before comparing
 * against query-level keyword trade patterns.
 */
export function detectTradeBucketsFromIndustryLabel(
  label: string,
): Set<TradeBucket> {
  const buckets = detectTradeBuckets(label);
  if (!label) return buckets;
  for (const [bucket, patterns] of Object.entries(
    INDUSTRY_LABEL_PATTERNS,
  ) as Array<[TradeBucket, RegExp[]]>) {
    if (patterns.some((re) => re.test(label))) {
      buckets.add(bucket);
    }
  }
  return buckets;
}

function normalizeIndustryLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return null;
  if (GENERIC_INDUSTRY_LABELS.has(cleaned.toLowerCase())) return null;
  return cleaned;
}

const DOMAIN_TRADE_PATTERNS: Record<TradeBucket, RegExp[]> = {
  hvac: [/hvac/i, /aircondition/i, /heatingandcooling/i, /furnace/i],
  plumbing: [/plumb(?:er|ing)/i, /drainclean/i],
  roofing: [/roof(?:er|ing)/i],
  electrical: [/electric(?:ian|al)/i],
  dental: [/dent(?:ist|al)/i, /orthodont/i],
  legal: [/attorney/i, /lawfirm/i, /lawyer/i],
  landscaping: [/landscap(?:er|ing)/i, /lawncare/i],
  pest_control: [/pestcontrol/i, /exterminator/i],
};

export function detectTradeBucketsFromDomain(targetUrl: string): Set<TradeBucket> {
  const hint = domainHintText(targetUrl);
  const buckets = new Set<TradeBucket>();
  if (!hint) return buckets;
  const compact = hint.replace(/\s+/g, "");
  for (const [bucket, patterns] of Object.entries(DOMAIN_TRADE_PATTERNS) as Array<
    [TradeBucket, RegExp[]]
  >) {
    if (patterns.some((re) => re.test(hint) || re.test(compact))) {
      buckets.add(bucket);
    }
  }
  return buckets;
}

function domainHintText(targetUrl: string): string {
  try {
    const hostname = new URL(targetUrl).hostname.replace(/^www\./i, "");
    const root = hostname.split(".")[0] ?? "";
    return root.replace(/[-_]+/g, " ");
  } catch {
    return "";
  }
}

function extractCityForQuery(searchLocation: string): string {
  const city = searchLocation.split(",")[0]?.trim() ?? "";
  return city;
}

function buildGroundedKeywords(
  industryLabel: string,
  searchLocation: string,
  existing: string[],
  targetCount: number,
): string[] {
  const phrase = industryLabel.toLowerCase();
  const city = extractCityForQuery(searchLocation);
  const candidates = city
    ? [
        `${phrase} ${city}`,
        `best ${phrase} ${city}`,
        `${phrase} company ${city}`,
        `local ${phrase} ${city}`,
        `${phrase} near me`,
      ]
    : [
        `${phrase} near me`,
        `best ${phrase}`,
        `${phrase} company`,
        `local ${phrase}`,
        `${phrase} services`,
      ];

  const out = [...existing];
  const seen = new Set(out.map((k) => k.toLowerCase().trim()));

  for (const candidate of candidates) {
    if (out.length >= targetCount) break;
    const normalized = candidate.replace(/\s+/g, " ").trim();
    const key = normalized.toLowerCase();
    if (normalized && !seen.has(key)) {
      seen.add(key);
      out.push(normalized);
    }
  }

  return out.slice(0, targetCount);
}

export interface KeywordGuardInput {
  keywords: string[];
  explicitIndustry?: string | null;
  detectedIndustry?: string | null;
  targetUrl: string;
  searchLocation: string;
  targetCount?: number;
}

export interface KeywordGuardResult {
  keywords: string[];
  sanitized: boolean;
  rejectedKeywords: string[];
  expectedIndustry: string | null;
  reason: string | null;
}

/**
 * Verifies that generated audit keywords do not belong to a conflicting trade
 * relative to the explicit industry, detected industry, or domain trade hint.
 * Off-industry trade keywords are stripped and replaced with grounded
 * industry + city queries.
 */
export function sanitizeIndustryKeywords(
  input: KeywordGuardInput,
): KeywordGuardResult {
  const targetCount = Math.max(1, input.targetCount ?? input.keywords.length ?? 5);
  const explicitLabel = normalizeIndustryLabel(input.explicitIndustry);
  const detectedLabel = normalizeIndustryLabel(input.detectedIndustry);
  const expectedIndustry = explicitLabel ?? detectedLabel;

  // Multi-trade umbrella categories (e.g. "Home Services", "General Contractor")
  // legitimately span multiple home trades, so skip trade-conflict stripping.
  if (expectedIndustry && BROAD_HOME_UMBRELLA_PATTERN.test(expectedIndustry)) {
    return {
      keywords: input.keywords,
      sanitized: false,
      rejectedKeywords: [],
      expectedIndustry,
      reason: null,
    };
  }

  const expectedTrades = expectedIndustry
    ? detectTradeBucketsFromIndustryLabel(expectedIndustry)
    : detectTradeBucketsFromDomain(input.targetUrl);

  // If neither an industry label nor a clear domain trade is known, we have no
  // grounded expected industry to judge against.
  if (!expectedIndustry && expectedTrades.size === 0) {
    return {
      keywords: input.keywords,
      sanitized: false,
      rejectedKeywords: [],
      expectedIndustry: null,
      reason: null,
    };
  }

  const kept: string[] = [];
  const rejected: string[] = [];

  for (const kw of input.keywords) {
    const kwTrades = detectTradeBuckets(kw);
    const hasConflictingTrade =
      kwTrades.size > 0 &&
      [...kwTrades].some((bucket) => !expectedTrades.has(bucket));

    if (hasConflictingTrade) {
      rejected.push(kw);
    } else {
      kept.push(kw);
    }
  }

  if (rejected.length === 0) {
    return {
      keywords: input.keywords,
      sanitized: false,
      rejectedKeywords: [],
      expectedIndustry,
      reason: null,
    };
  }

  const synthesisLabel =
    expectedIndustry ??
    TRADE_DISPLAY_LABEL[[...expectedTrades][0]];

  const keywords = buildGroundedKeywords(
    synthesisLabel,
    input.searchLocation,
    kept,
    targetCount,
  );

  return {
    keywords,
    sanitized: true,
    rejectedKeywords: rejected,
    expectedIndustry: synthesisLabel,
    reason: `Removed ${rejected.length} off-industry keyword(s) that conflicted with "${synthesisLabel}".`,
  };
}
