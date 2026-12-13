// =============================================================================
// lib/waas/review-hold.ts
// Internal review hold (migration 038, job F3).
//
// Review is an internal quality/abuse queue, not a step the prospect waits on.
// A held tenant's launch path is paused: no checkout, no launch button, and the
// portal shows a neutral "we'll be in touch". Hold and release are admin
// actions; the F4 payment webhook uses holdTenantForReview when a paid tenant
// fails the internal check (hold + manual review, never an automatic refund).
//
// Every helper is safe before migration 038 is applied: reads report "not held"
// and writes return { ok: false, reason: "column_missing" } instead of throwing.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

export const HOLD_NEUTRAL_MESSAGE =
  "We'll be in touch about next steps for your site.";

export const HOLD_REASON_MAX = 500;

export interface ReviewHoldState {
  held: boolean;
  /**
   * True when the hold could not be read for a reason other than the
   * pre-migration missing column (outage, permissions, ...). Display code may
   * treat this as not held; launch-time callers must fail closed (see
   * isLaunchBlocked).
   */
  unknown: boolean;
  reason: string | null;
  heldAt: string | null;
  heldBy: string | null;
}

export const NOT_HELD: ReviewHoldState = {
  held: false,
  unknown: false,
  reason: null,
  heldAt: null,
  heldBy: null,
};

export type ReviewHoldResult =
  | { ok: true }
  | { ok: false; reason: "column_missing" | "db_error" | "invalid_input" };

/** Narrow raw tenant columns to a hold state; anything unexpected is "not held". */
export function parseReviewHold(row: unknown): ReviewHoldState {
  if (!row || typeof row !== "object") return NOT_HELD;
  const r = row as Record<string, unknown>;
  if (r.review_hold !== true) return NOT_HELD;
  return {
    held: true,
    unknown: false,
    reason: typeof r.review_hold_reason === "string" ? r.review_hold_reason : null,
    heldAt: typeof r.review_hold_at === "string" ? r.review_hold_at : null,
    heldBy: typeof r.review_hold_by === "string" ? r.review_hold_by : null,
  };
}

/** True when the hold is set: what the portal shows. Lenient on unknown. */
export function isLaunchPaused(s: Pick<ReviewHoldState, "held"> | null | undefined): boolean {
  return Boolean(s?.held);
}

/**
 * Launch-time decision (checkout, approval, deploy): blocked when held OR when
 * the hold could not be read. Fail closed on unknown, never open.
 */
export function isLaunchBlocked(
  s: Pick<ReviewHoldState, "held" | "unknown"> | null | undefined,
): boolean {
  return !s || s.held || s.unknown;
}

export const HOLD_UNKNOWN_MESSAGE =
  "We couldn't confirm the review hold just now. Please try again in a moment.";

/** Only the pre-migration "column is not there yet" case; not any other error. */
export function isMissingColumn(message: string | undefined): boolean {
  const m = message ?? "";
  return /review_hold/i.test(m) && /does not exist|could not find|schema cache/i.test(m);
}

/**
 * Read a tenant's hold state. A missing column (pre-migration) reads as not
 * held. Any other read error returns { held: false, unknown: true }: display
 * stays lenient, but launch-time callers must use isLaunchBlocked so an outage
 * can never let a held tenant through. F4 must call this server-side before
 * creating a checkout session.
 */
export async function getReviewHold(
  client: SupabaseClient,
  tenantId: string,
): Promise<ReviewHoldState> {
  try {
    const { data, error } = await client
      .from("tenants")
      .select("review_hold, review_hold_reason, review_hold_at, review_hold_by")
      .eq("id", tenantId)
      .maybeSingle();
    if (error) {
      if (isMissingColumn(error.message)) return NOT_HELD;
      console.warn(`[WaaS] review hold read failed: ${error.message}`);
      return { ...NOT_HELD, unknown: true };
    }
    return parseReviewHold(data);
  } catch (e) {
    console.warn("[WaaS] review hold read threw:", e);
    return { ...NOT_HELD, unknown: true };
  }
}

function cleanReason(reason: string | null | undefined): string | null {
  const t = (reason ?? "").trim().slice(0, HOLD_REASON_MAX);
  return t || null;
}

/** Place a hold. `by` is an admin user id, or "system" for the payment webhook. */
export async function setReviewHold(
  client: SupabaseClient,
  tenantId: string,
  by: string,
  reason?: string | null,
): Promise<ReviewHoldResult> {
  if (!tenantId || !by) return { ok: false, reason: "invalid_input" };
  try {
    const { error } = await client
      .from("tenants")
      .update({
        review_hold: true,
        review_hold_reason: cleanReason(reason),
        review_hold_at: new Date().toISOString(),
        review_hold_by: by,
      })
      .eq("id", tenantId);
    if (error) {
      return { ok: false, reason: isMissingColumn(error.message) ? "column_missing" : "db_error" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "db_error" };
  }
}

/** Release a hold. The reason and who/when are cleared; the launch path reopens. */
export async function clearReviewHold(
  client: SupabaseClient,
  tenantId: string,
): Promise<ReviewHoldResult> {
  if (!tenantId) return { ok: false, reason: "invalid_input" };
  try {
    const { error } = await client
      .from("tenants")
      .update({
        review_hold: false,
        review_hold_reason: null,
        review_hold_at: null,
        review_hold_by: null,
      })
      .eq("id", tenantId);
    if (error) {
      return { ok: false, reason: isMissingColumn(error.message) ? "column_missing" : "db_error" };
    }
    return { ok: true };
  } catch {
    return { ok: false, reason: "db_error" };
  }
}

/**
 * For the F4 payment webhook: a tenant that paid but fails the internal check
 * is held for manual review. Never refunds or rejects automatically.
 */
export function holdTenantForReview(
  client: SupabaseClient,
  tenantId: string,
  reason: string,
): Promise<ReviewHoldResult> {
  return setReviewHold(client, tenantId, "system", reason);
}
