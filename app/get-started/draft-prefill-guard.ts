// =============================================================================
// Onboarding Session / Draft Pre-Fill Guard
//
// Pure, side-effect-free helpers for gating session/draft restoration on
// /get-started so a stored draft from a previous business or different audit
// cannot contaminate a fresh or cross-business onboarding flow.
//
// Designed to be wired directly into StepBusinessIdentity alongside PR #376's
// `isSameBusinessAsAudit` helper while preserving legitimate same-business
// draft recovery and the "Clear pre-fill" escape hatch.
// =============================================================================

export interface AuditedBusinessIdentity {
  auditedName?: string | null;
  targetUrl?: string | null;
  location?: string | null;
}

export interface OnboardingDraftIdentity {
  legal_name?: string | null;
  email?: string | null;
  city?: string | null;
  /** Audit ID active when the draft was saved, if any. */
  auditId?: string | null;
  /** Ephemeral tab/session token created when the draft was saved, if any. */
  sessionId?: string | null;
  /** True once onboarding has completed so finished submissions are never re-applied. */
  completed?: boolean;
  /** Epoch milliseconds when the draft was last saved. */
  savedAt?: number | null;
}

export interface OnboardingDraftRestoreContext {
  /** Active audit ID on the current /get-started arrival, if any. */
  auditId?: string | null;
  /** Loaded identity of the active audit, if available. */
  auditedIdentity?: AuditedBusinessIdentity | null;
  /** Current browser session token (e.g. from sessionStorage) for direct visits. */
  sessionId?: string | null;
  /** Current timestamp in ms (injectable for deterministic tests). */
  now?: number;
  /** Maximum age for a stored draft in ms (defaults to 24 hours). */
  maxAgeMs?: number;
}

export type DraftRestoreRejectReason =
  | "empty_draft"
  | "completed_draft"
  | "expired_draft"
  | "different_audit"
  | "awaiting_audit_identity"
  | "different_business"
  | "different_session";

export interface DraftRestoreDecision {
  allow: boolean;
  reason: "ok" | DraftRestoreRejectReason;
}

export type SameBusinessMatcher = (
  businessName: string,
  auditedIdentity: AuditedBusinessIdentity,
) => boolean;

export const DEFAULT_DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const DRAFT_STORAGE_PREFIX = "waas_onboarding_draft";

const BUSINESS_SUFFIX_RE =
  /\b(llc|l\.l\.c\.|inc|inc\.|incorporated|corp|corp\.|corporation|ltd|ltd\.|limited|co|co\.|company|pllc|lp|llp)\b/gi;

const CONNECTOR_STOP_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "in",
  "of",
  "on",
  "the",
  "to",
]);

/**
 * Common generic/trade words that alone (or only combined with other generic
 * words) must never be treated as a distinctive business-name match.
 */
const GENERIC_BUSINESS_TOKENS = new Set([
  "accounting",
  "agency",
  "air",
  "all",
  "american",
  "associates",
  "auto",
  "automotive",
  "bakery",
  "best",
  "builders",
  "building",
  "cafe",
  "care",
  "city",
  "clean",
  "cleaning",
  "commercial",
  "complete",
  "conditioning",
  "construction",
  "consulting",
  "contracting",
  "contractor",
  "contractors",
  "control",
  "cooling",
  "county",
  "craft",
  "custom",
  "dental",
  "design",
  "digital",
  "door",
  "doors",
  "drain",
  "electric",
  "electrical",
  "electrician",
  "elite",
  "enterprises",
  "estate",
  "experts",
  "express",
  "fencing",
  "flooring",
  "garage",
  "group",
  "handyman",
  "heating",
  "holdings",
  "home",
  "hvac",
  "industries",
  "insurance",
  "landscaping",
  "law",
  "lawn",
  "legal",
  "local",
  "maintenance",
  "marketing",
  "mechanical",
  "media",
  "medical",
  "metro",
  "moving",
  "national",
  "painting",
  "partners",
  "pest",
  "plumber",
  "plumbing",
  "pool",
  "premier",
  "pro",
  "pros",
  "quality",
  "real",
  "realty",
  "remodeling",
  "repair",
  "repairs",
  "residential",
  "restaurant",
  "roofer",
  "roofing",
  "salon",
  "security",
  "service",
  "services",
  "sewer",
  "shop",
  "siding",
  "solar",
  "solutions",
  "spa",
  "specialists",
  "storage",
  "store",
  "studio",
  "supply",
  "systems",
  "tech",
  "total",
  "tree",
  "water",
  "window",
  "windows",
  "works",
]);

/**
 * Scope client-side draft storage keys by audit context so an audit-linked
 * arrival never collides with a direct visit or a different audit's draft.
 */
export function getOnboardingDraftStorageKey(auditId?: string | null): string {
  const normalizedAuditId = auditId?.trim();
  if (normalizedAuditId) {
    return `${DRAFT_STORAGE_PREFIX}:audit:${normalizedAuditId}`;
  }
  return `${DRAFT_STORAGE_PREFIX}:direct`;
}

function normalizeBusinessToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(BUSINESS_SUFFIX_RE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenizeMeaningful(normalized: string): string[] {
  return normalized
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !CONNECTOR_STOP_WORDS.has(token));
}

function hasDistinctiveToken(tokens: readonly string[]): boolean {
  return tokens.some((token) => !GENERIC_BUSINESS_TOKENS.has(token));
}

/**
 * Conservative token-set correspondence for genuine same-business name
 * variants (e.g. "Acme Plumbing" vs "Acme Plumbing & Heating" or
 * "The Acme Plumbing"). Rejects single-token partial matches (e.g. "Acme" or
 * "Plumbing" vs "Acme Plumbing") and generic-only token subsets (e.g.
 * "Plumbing Services" vs "Acme Plumbing Services").
 */
function hasStrictTokenCorrespondence(aNorm: string, bNorm: string): boolean {
  const aTokens = Array.from(new Set(tokenizeMeaningful(aNorm)));
  const bTokens = Array.from(new Set(tokenizeMeaningful(bNorm)));
  if (aTokens.length === 0 || bTokens.length === 0) return false;

  const bSet = new Set(bTokens);
  if (aTokens.length === bTokens.length && aTokens.every((t) => bSet.has(t))) {
    return hasDistinctiveToken(aTokens);
  }

  const [shorter, longer] =
    aTokens.length <= bTokens.length ? [aTokens, bTokens] : [bTokens, aTokens];
  if (shorter.length < 2) return false;
  if (!hasDistinctiveToken(shorter)) return false;

  const longerSet = new Set(longer);
  return shorter.every((token) => longerSet.has(token));
}

function extractDomainRoot(urlOrHost: string | null | undefined): string {
  if (!urlOrHost) return "";
  const trimmed = urlOrHost.trim();
  if (!trimmed) return "";
  try {
    const withProto = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const host = new URL(withProto).hostname.replace(/^www\./i, "");
    const parts = host.split(".");
    const stem = parts.length > 1 ? parts.slice(0, -1).join(" ") : host;
    return normalizeBusinessToken(stem);
  } catch {
    return normalizeBusinessToken(trimmed);
  }
}

/**
 * Fallback same-business matcher when PR #376's `isSameBusinessAsAudit` is not
 * injected. Compares normalized business names and domain roots conservatively
 * (fails closed when neither name nor domain matches).
 */
export function isDraftBusinessCompatibleWithAudit(
  draftBusinessName: string | null | undefined,
  auditedIdentity: AuditedBusinessIdentity | null | undefined,
): boolean {
  if (!draftBusinessName || !auditedIdentity) return false;
  const draftNorm = normalizeBusinessToken(draftBusinessName);
  const draftCompact = draftNorm.replace(/\s+/g, "");
  if (draftCompact.length < 2) return false;

  const candidates = [
    auditedIdentity.auditedName
      ? normalizeBusinessToken(auditedIdentity.auditedName)
      : "",
    extractDomainRoot(auditedIdentity.targetUrl),
  ].filter((c) => c.length >= 2);

  if (candidates.length === 0) return false;

  return candidates.some((candidate) => {
    const candidateCompact = candidate.replace(/\s+/g, "");
    return (
      draftNorm === candidate ||
      draftCompact === candidateCompact ||
      hasStrictTokenCorrespondence(draftNorm, candidate)
    );
  });
}

function hasAnyIdentityField(draft: OnboardingDraftIdentity): boolean {
  return Boolean(
    draft.legal_name?.trim() || draft.email?.trim() || draft.city?.trim(),
  );
}

/**
 * Decide whether a saved onboarding session/draft may pre-fill Step 1 fields.
 *
 * Rules:
 * - Reject empty, completed, or expired drafts.
 * - On an audit-linked arrival (`context.auditId` set):
 *   - Never restore a draft created for a different audit ID.
 *   - If `auditedIdentity` is loaded and the draft has a business name, require
 *     a same-business match.
 *   - If the draft came from an unlinked session (`!draft.auditId`), fail
 *     closed until `auditedIdentity` is loaded AND confirmed to match the
 *     draft's business name.
 * - On a direct arrival (`!context.auditId`):
 *   - Never restore a draft bound to a specific audit ID.
 *   - When a `sessionId` is tracked, require the draft to belong to the same
 *     session context so a new session starts clean.
 */
export function evaluateDraftPrefill(
  draft: OnboardingDraftIdentity | null | undefined,
  context: OnboardingDraftRestoreContext,
  matchesAuditBusiness: SameBusinessMatcher = isDraftBusinessCompatibleWithAudit,
): DraftRestoreDecision {
  if (!draft || !hasAnyIdentityField(draft)) {
    return { allow: false, reason: "empty_draft" };
  }

  if (draft.completed) {
    return { allow: false, reason: "completed_draft" };
  }

  const maxAgeMs = context.maxAgeMs ?? DEFAULT_DRAFT_MAX_AGE_MS;
  const now = context.now ?? Date.now();
  if (
    typeof draft.savedAt === "number" &&
    Number.isFinite(draft.savedAt) &&
    now - draft.savedAt > maxAgeMs
  ) {
    return { allow: false, reason: "expired_draft" };
  }

  const activeAuditId = context.auditId?.trim() || null;
  const draftAuditId = draft.auditId?.trim() || null;

  if (activeAuditId) {
    if (draftAuditId && draftAuditId !== activeAuditId) {
      return { allow: false, reason: "different_audit" };
    }

    const draftName = draft.legal_name?.trim() || "";

    if (!draftAuditId) {
      // Unlinked previous-session draft must not pre-fill an audit-linked visit
      // unless we have loaded the audit identity and confirmed same business.
      if (!context.auditedIdentity) {
        return { allow: false, reason: "awaiting_audit_identity" };
      }
      if (!draftName || !matchesAuditBusiness(draftName, context.auditedIdentity)) {
        return { allow: false, reason: "different_business" };
      }
      return { allow: true, reason: "ok" };
    }

    // Same auditId: still guard if the user typed a different business name
    // than the audited one.
    if (
      context.auditedIdentity &&
      draftName &&
      !matchesAuditBusiness(draftName, context.auditedIdentity)
    ) {
      return { allow: false, reason: "different_business" };
    }

    return { allow: true, reason: "ok" };
  }

  // Direct arrival (no auditId): never bleed an audit-linked draft in.
  if (draftAuditId) {
    return { allow: false, reason: "different_audit" };
  }

  // Require matching session context when sessionId tracking is enabled.
  const activeSessionId = context.sessionId?.trim() || null;
  if (activeSessionId) {
    const draftSessionId = draft.sessionId?.trim() || null;
    if (!draftSessionId || draftSessionId !== activeSessionId) {
      return { allow: false, reason: "different_session" };
    }
  }

  return { allow: true, reason: "ok" };
}

export function shouldApplySessionDraftPrefill(
  draft: OnboardingDraftIdentity | null | undefined,
  context: OnboardingDraftRestoreContext,
  matchesAuditBusiness?: SameBusinessMatcher,
): boolean {
  return evaluateDraftPrefill(draft, context, matchesAuditBusiness).allow;
}
