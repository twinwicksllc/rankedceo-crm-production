// =============================================================================
// lib/waas/launch-checkout.ts
// Core of the "Launch my site" actions (job F4), with Stripe and the database
// injected so the rules are unit tested. The server actions in
// lib/waas/actions/billing.ts are thin wrappers around these.
// =============================================================================

import { getReviewHold } from "./review-hold";
import {
  buildLaunchSessionParams,
  formatLaunchAmount,
  LAUNCH_BLOCK_MESSAGE,
  launchBlockReason,
  type LaunchBlockReason,
} from "./launch";
import type { SupabaseClient } from "@supabase/supabase-js";

/** The slice of the Stripe client these helpers use. */
export interface LaunchStripe {
  checkout: {
    sessions: {
      create(params: ReturnType<typeof buildLaunchSessionParams>): Promise<{ url: string | null }>;
    };
  };
  prices: {
    retrieve(id: string): Promise<{ unit_amount: number | null; currency: string }>;
  };
}

export type StartLaunchResult =
  | { ok: true; url: string }
  | { ok: false; error: string; reason: LaunchBlockReason | "not_configured" | "no_portal_link" | "stripe_error" };

export interface StartLaunchDeps {
  client: SupabaseClient;
  stripe: () => LaunchStripe;
  /** Stripe Price id from the environment (WAAS_STRIPE_PRICE_LAUNCH). */
  priceId: string | null | undefined;
  /** Absolute portal URLs on the waas host, or null when there is no real review token. */
  returnUrls: { success: string; cancel: string } | null;
}

/**
 * Start the one-time launch checkout. Checked server-side, in this order: the
 * price is configured, the tenant is at free_build_ready (not already paid), the
 * review hold is clear (held and unknown both block: fail closed).
 */
export async function startLaunchCheckout(
  deps: StartLaunchDeps,
  tenantId: string,
): Promise<StartLaunchResult> {
  if (!deps.priceId) {
    return { ok: false, reason: "not_configured", error: "Launch checkout isn't available yet." };
  }
  if (!deps.returnUrls) {
    return { ok: false, reason: "no_portal_link", error: "Launch checkout isn't available for this link." };
  }

  const { data: row } = await deps.client
    .from("tenants")
    .select("funnel_stage, submitted_by_email")
    .eq("id", tenantId)
    .maybeSingle();
  const tenant = row as { funnel_stage?: string | null; submitted_by_email?: string | null } | null;

  const hold = await getReviewHold(deps.client, tenantId);
  const reason = launchBlockReason({
    funnelStage: tenant?.funnel_stage,
    held: hold.held,
    holdUnknown: hold.unknown,
  });
  if (reason) return { ok: false, reason, error: LAUNCH_BLOCK_MESSAGE[reason] };

  try {
    const session = await deps.stripe().checkout.sessions.create(
      buildLaunchSessionParams({
        priceId: deps.priceId,
        tenantId,
        successUrl: deps.returnUrls.success,
        cancelUrl: deps.returnUrls.cancel,
        customerEmail: tenant?.submitted_by_email ?? null,
      }),
    );
    if (!session.url) {
      return { ok: false, reason: "stripe_error", error: "Couldn't start checkout. Please try again." };
    }
    return { ok: true, url: session.url };
  } catch (err) {
    console.error("[WaaS] launch checkout failed:", err instanceof Error ? err.message : err);
    return { ok: false, reason: "stripe_error", error: "Couldn't start checkout. Please try again." };
  }
}

export interface LaunchOffer {
  /** True when a Price id is configured: the card shows the launch offer. */
  available: boolean;
  /** Amount as Stripe reports it, formatted for display; null when unreadable. Never hardcoded. */
  amountLabel: string | null;
}

/** Read the launch amount from Stripe. Never throws: a Stripe problem hides the amount only. */
export async function readLaunchOffer(deps: {
  priceId: string | null | undefined;
  stripe: () => LaunchStripe;
}): Promise<LaunchOffer> {
  if (!deps.priceId) return { available: false, amountLabel: null };
  try {
    const price = await deps.stripe().prices.retrieve(deps.priceId);
    return { available: true, amountLabel: formatLaunchAmount(price.unit_amount, price.currency) };
  } catch (err) {
    console.error("[WaaS] launch price read failed:", err instanceof Error ? err.message : err);
    return { available: true, amountLabel: null };
  }
}
