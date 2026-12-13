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
  reason: string | null;
  heldAt: string | null;
  heldBy: string | null;
}

export const NOT_HELD: ReviewHoldState = {
  held: false,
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
    reason: typeof r.review_hold_reason === "string" ? r.review_hold_reason : null,
    heldAt: typeof r.review_hold_at === "string" ? r.review_hold_at : null,
    heldBy: typeof r.review_hold_by === "string" ? r.review_hold_by : null,
  };
}

/** True when the launch path (checkout / launch button) must be paused. */
export function isLaunchPaused(s: Pick<ReviewHoldState, "held"> | null | undefined): boolean {
  return Boolean(s?.held);
}

function isMissingColumn(message: string | undefined): boolean {
  return /review_hold|column .* does not exist|schema cache/i.test(message ?? "");
}

/**
 * Read a tenant's hold state. Fails open on a missing column (pre-migration)
 * or any error: a read problem must never lock out a real customer. F4 should
 * additionally call this server-side before creating a checkout session.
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
      if (!isMissingColumn(error.message)) {
        console.warn(`[WaaS] review hold read failed: ${error.message}`);
      }
      return NOT_HELD;
    }
    return parseReviewHold(data);
  } catch (e) {
    console.warn("[WaaS] review hold read threw:", e);
    return NOT_HELD;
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
