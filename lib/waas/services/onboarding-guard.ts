// =============================================================================
// Abuse guard for the free build (job F8)
//
// The free starter build costs us compute, storage and an email, so onboarding
// gets the same kind of protection the website lead form has
// (tenant-lead-guard.ts), with no third-party service:
//   1. a honeypot field no real visitor fills,
//   2. a minimum fill time before the first step is submitted,
//   3. caps counted in the tenants table, so they work on serverless where
//      in-memory counters do not: per IP, per email, and per source audit.
// Checked when a tenant is created (step 1) and again at submit.
//
// A tripped honeypot or timing check returns a fake success at step 1, so a bot
// learns nothing. A tripped cap returns a plain, retry-later message because a
// real person (an agency, an office behind one address) needs to know.
//
// The limits are starting values, not policy: Tom owns them. Pure functions;
// the counts come in from the caller.
// =============================================================================

import { checkSpamSignals, hashIp } from "@/lib/waas/services/tenant-lead-guard";

export const ONBOARDING_WINDOW_MS = 24 * 60 * 60 * 1000;

export const ONBOARDING_LIMITS = {
  /** Tenants created per IP per window. */
  startPerIp: 10,
  /** Tenants created per email per window. */
  startPerEmail: 5,
  /** Tenants ever created from one audit. Generous: a reload starts a new tenant. */
  startPerAudit: 5,
  /** Completed submissions per IP per window (each sends one email and a build). */
  submitPerIp: 5,
  /** Completed submissions per email per window (stops mailing a third party). */
  submitPerEmail: 3,
} as const;

export const ONBOARDING_RATE_ERROR =
  "We couldn't start another site from this connection right now. Please try again later, or contact us if you think this is a mistake.";

export type OnboardingVerdict = "ok" | "bot" | "rate_limited";

export interface StartCounts {
  ip: number;
  email: number;
  audit: number;
}

export function checkOnboardingStart(input: {
  website?: string | null;
  shownAt?: number | null;
  now: number;
  counts: StartCounts;
}): OnboardingVerdict {
  if (
    checkSpamSignals({
      website: input.website,
      shownAt: input.shownAt,
      now: input.now,
    }) === "bot"
  ) {
    return "bot";
  }
  const c = input.counts;
  if (
    c.ip >= ONBOARDING_LIMITS.startPerIp ||
    c.email >= ONBOARDING_LIMITS.startPerEmail ||
    c.audit >= ONBOARDING_LIMITS.startPerAudit
  ) {
    return "rate_limited";
  }
  return "ok";
}

export function checkOnboardingSubmit(counts: {
  ip: number;
  email: number;
}): OnboardingVerdict {
  return counts.ip >= ONBOARDING_LIMITS.submitPerIp ||
    counts.email >= ONBOARDING_LIMITS.submitPerEmail
    ? "rate_limited"
    : "ok";
}

/** Salted hash of the visitor's IP for onboarding; the raw address is never stored. */
export function hashOnboardingIp(ip: string | null): string | null {
  return hashIp(ip, "onboarding");
}

/** Where the creator's IP hash lives inside tenants.brand_config. */
export const ONBOARDING_META_KEY = "onboarding_meta";

export function readStoredIpHash(brandConfig: unknown): string | null {
  const meta = (brandConfig as Record<string, unknown> | null)?.[
    ONBOARDING_META_KEY
  ] as { ip_hash?: unknown } | undefined;
  return typeof meta?.ip_hash === "string" && meta.ip_hash ? meta.ip_hash : null;
}
