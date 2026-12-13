// =============================================================================
// lib/waas/launch.ts
// One-time "Launch my site" payment (job F4). Pure helpers: no Stripe, no DB.
//
// The price is NEVER in code. It lives in Stripe as a Price; this repo only
// knows the env var that holds that Price's id (WAAS_STRIPE_PRICE_LAUNCH). Tom
// changes the amount in Stripe with no deploy, and test mode vs live mode is
// just which key and Price id are set.
// =============================================================================

import { parseFunnelStage } from "./funnel";
import type { WaasFunnelStage } from "./types";

/** Env var holding the Stripe Price id for the one-time launch fee. */
export const LAUNCH_PRICE_ENV = "WAAS_STRIPE_PRICE_LAUNCH";

/** Checkout metadata that marks a session as the launch payment. */
export const LAUNCH_FUNNEL_METADATA = "launch";

/** The stage a tenant must be at to be offered (and to start) launch checkout. */
export const LAUNCH_ELIGIBLE_STAGE: WaasFunnelStage = "free_build_ready";

export type LaunchBlockReason =
  | "not_ready" // free build isn't finished yet (or onboarding isn't)
  | "already_paid" // payment already received (or the site is live)
  | "held" // internal review hold
  | "hold_unknown"; // hold could not be read: fail closed

/** Why a tenant can't start launch checkout, or null when they can. */
export function launchBlockReason(args: {
  funnelStage: unknown;
  held: boolean;
  holdUnknown: boolean;
}): LaunchBlockReason | null {
  const stage = parseFunnelStage(args.funnelStage);
  if (stage === "paid_in_polish_queue" || stage === "live") return "already_paid";
  if (args.held) return "held";
  if (args.holdUnknown) return "hold_unknown";
  if (stage !== LAUNCH_ELIGIBLE_STAGE) return "not_ready";
  return null;
}

/** Prospect-safe message for each block reason (never reveals an internal reason). */
export const LAUNCH_BLOCK_MESSAGE: Record<LaunchBlockReason, string> = {
  not_ready: "Your free starter build isn't ready to launch yet.",
  already_paid: "Your payment has already been received.",
  held: "We'll be in touch about next steps for your site.",
  hold_unknown: "We couldn't confirm your launch status just now. Please try again in a moment.",
};

/** Money for display, from Stripe's minor units. Null when either part is missing. */
export function formatLaunchAmount(
  unitAmount: number | null | undefined,
  currency: string | null | undefined,
): string | null {
  if (typeof unitAmount !== "number" || !currency) return null;
  try {
    const fmt = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    });
    const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
    return fmt.format(unitAmount / 10 ** digits);
  } catch {
    return null;
  }
}

export interface LaunchSessionInput {
  priceId: string;
  tenantId: string;
  successUrl: string;
  cancelUrl: string;
  customerEmail?: string | null;
}

/**
 * Parameters for the Stripe Checkout Session. mode is "payment" (one-time, not a
 * subscription). The session carries funnel=launch and the tenant id so the
 * webhook can tell this payment apart from a subscription checkout.
 */
export function buildLaunchSessionParams(input: LaunchSessionInput) {
  const metadata = {
    funnel: LAUNCH_FUNNEL_METADATA,
    waas_tenant_id: input.tenantId,
  };
  return {
    mode: "payment" as const,
    line_items: [{ price: input.priceId, quantity: 1 }],
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
    client_reference_id: input.tenantId,
    ...(input.customerEmail ? { customer_email: input.customerEmail } : {}),
    metadata,
    // Same metadata on the PaymentIntent so the payment is traceable in Stripe.
    payment_intent_data: { metadata },
  };
}

/** The slice of a Checkout Session the webhook reads. */
export interface LaunchSessionLike {
  id: string;
  mode?: string | null;
  payment_status?: string | null;
  metadata?: Record<string, string> | null;
}

export type ParsedLaunchSession =
  | { kind: "not_launch" }
  | { kind: "unpaid" } // launch session, but money hasn't arrived (async methods)
  | { kind: "invalid" } // launch session with no tenant id
  | { kind: "paid"; tenantId: string; sessionId: string };

/** Classify a completed Checkout Session for the launch branch of the webhook. */
export function parseLaunchSession(s: LaunchSessionLike): ParsedLaunchSession {
  if (s.mode !== "payment" || s.metadata?.funnel !== LAUNCH_FUNNEL_METADATA) {
    return { kind: "not_launch" };
  }
  const tenantId = s.metadata?.waas_tenant_id?.trim();
  if (!tenantId) return { kind: "invalid" };
  if (s.payment_status !== "paid") return { kind: "unpaid" };
  return { kind: "paid", tenantId, sessionId: s.id };
}

export type LaunchCardState =
  | "hidden"
  | "offer" // free build is ready: show the launch button
  | "confirming" // back from Stripe but the webhook has not flipped the stage yet
  | "paid" // the webhook flipped the stage: payment received
  | "held"; // internal hold: neutral "we'll be in touch", no button

/**
 * What the portal's launch card shows. "paid" requires the funnel stage the
 * webhook sets: coming back from Stripe (returned=success) alone only ever
 * yields "confirming", never "payment received".
 */
export function launchCardState(args: {
  funnelStage: unknown;
  held: boolean;
  offerAvailable: boolean;
  returned: "success" | "cancelled" | null;
}): LaunchCardState {
  const stage = parseFunnelStage(args.funnelStage);
  if (stage === "paid_in_polish_queue") return "paid";
  if (stage === "live") return "hidden";
  // A hold shows the neutral message at any earlier stage, not just once the build is ready.
  if (args.held) return "held";
  if (stage !== LAUNCH_ELIGIBLE_STAGE) return "hidden";
  if (args.returned === "success") return "confirming";
  return args.offerAvailable ? "offer" : "hidden";
}
