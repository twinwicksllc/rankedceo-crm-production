// =============================================================================
// lib/waas/launch-payment.ts
// Applies a confirmed launch payment (job F4). Called by the Stripe webhook.
//
// Idempotent by construction: advanceFunnelStage is one conditional UPDATE that
// only matches a tenant still before paid_in_polish_queue, so a replayed event
// changes nothing. The partial unique index on launch_checkout_session_id (037)
// additionally stops one Checkout Session from being applied to two tenants.
//
// A tenant under internal review hold still has the payment recorded (the money
// is real); the hold stays in place for manual review. Nothing here refunds or
// rejects automatically.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { advanceFunnelStage } from "./funnel";
import { parseLaunchSession, type LaunchSessionLike } from "./launch";

export type LaunchPaymentOutcome =
  | { outcome: "ignored"; reason: "not_launch" | "unpaid" | "invalid" }
  | { outcome: "applied"; tenantId: string }
  | { outcome: "replay"; tenantId: string }
  /** A different session already paid for this tenant: needs a human (refund review). */
  | { outcome: "duplicate_payment"; tenantId: string; existingSessionId: string | null }
  | { outcome: "error"; tenantId: string; error: string };

/**
 * True when Stripe must retry the event: the payment could not be recorded.
 * Replays, duplicate payments and ignored events are final (200), and so is a
 * success. Only "error" asks for a retry, so a transient database failure or an
 * unapplied migration never leaves a paid tenant unrecorded.
 */
export function launchOutcomeNeedsRetry(o: LaunchPaymentOutcome): boolean {
  return o.outcome === "error";
}

export async function applyLaunchPayment(
  client: SupabaseClient,
  session: LaunchSessionLike,
  now: () => string = () => new Date().toISOString(),
): Promise<LaunchPaymentOutcome> {
  const parsed = parseLaunchSession(session);
  if (parsed.kind !== "paid") {
    return { outcome: "ignored", reason: parsed.kind };
  }
  const { tenantId, sessionId } = parsed;

  const res = await advanceFunnelStage(client, tenantId, "paid_in_polish_queue", {
    launch_paid_at: now(),
    launch_checkout_session_id: sessionId,
  });
  if (!res.ok) {
    return { outcome: "error", tenantId, error: `${res.reason}${res.error ? `: ${res.error}` : ""}` };
  }
  if (res.changed) return { outcome: "applied", tenantId };

  // Nothing changed: either this exact event was already applied, or the tenant
  // was already paid/live through a different session.
  const { data } = await client
    .from("tenants")
    .select("launch_checkout_session_id")
    .eq("id", tenantId)
    .maybeSingle();
  const existing = (data as { launch_checkout_session_id?: string | null } | null)
    ?.launch_checkout_session_id ?? null;
  if (existing === sessionId) return { outcome: "replay", tenantId };
  return { outcome: "duplicate_payment", tenantId, existingSessionId: existing };
}
