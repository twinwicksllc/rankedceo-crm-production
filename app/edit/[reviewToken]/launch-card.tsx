"use client";

// =============================================================================
// app/edit/[reviewToken]/launch-card.tsx
// "Launch my site" card (job F4), shown on the Overview and the Billing tab.
//
// - The amount is read from Stripe at view time (never in code), so the price
//   can change in Stripe without a deploy. If it can't be read the button still
//   works and the amount is shown on Stripe's checkout page.
// - "Payment received" appears only once the Stripe webhook has moved the funnel
//   stage. Coming back from Stripe shows "Confirming your payment" until then.
// - A held tenant sees a neutral "we'll be in touch" and no button.
// =============================================================================

import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createLaunchCheckoutSession,
  getLaunchOffer,
} from "@/lib/waas/actions/billing";
import {
  launchCardState,
  LAUNCH_ELIGIBLE_STAGE,
} from "@/lib/waas/launch";
import { HOLD_NEUTRAL_MESSAGE } from "@/lib/waas/review-hold";
import type { WaasFunnelStage } from "@/lib/waas/types";

const POLL_MS = 4000;
const POLL_MAX = 10;

interface LaunchCardProps {
  reviewToken: string;
  funnelStage: WaasFunnelStage | null;
  held: boolean;
}

export function LaunchCard({ reviewToken, funnelStage, held }: LaunchCardProps) {
  const router = useRouter();
  // The return flag comes from Stripe's redirect URL (?launch=success|cancelled).
  const launchParam = useSearchParams().get("launch");
  const returned = launchParam === "success" || launchParam === "cancelled" ? launchParam : null;
  const [offer, setOffer] = useState<{ available: boolean; amountLabel: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  // Read the amount from Stripe only when the offer can actually be shown.
  const offerEligible = funnelStage === LAUNCH_ELIGIBLE_STAGE && !held;
  useEffect(() => {
    if (!offerEligible) return;
    let live = true;
    getLaunchOffer({ reviewToken }).then((r) => {
      if (live && r.success && r.data) setOffer(r.data);
    });
    return () => {
      live = false;
    };
  }, [offerEligible, reviewToken]);

  const state = launchCardState({
    funnelStage,
    held,
    offerAvailable: Boolean(offer?.available),
    returned,
  });

  // Back from Stripe: wait for the webhook to flip the stage, re-reading a few times.
  useEffect(() => {
    if (state !== "confirming") return;
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      router.refresh();
      if (n >= POLL_MAX) clearInterval(t);
    }, POLL_MS);
    return () => clearInterval(t);
  }, [state, router]);

  const launch = () => {
    setError(null);
    start(async () => {
      const r = await createLaunchCheckoutSession({ reviewToken });
      if (r.success && r.data?.url) {
        window.location.href = r.data.url;
      } else {
        setError(r.error ?? "Couldn't start checkout. Please try again.");
      }
    });
  };

  if (state === "hidden") return null;

  return (
    <div
      data-testid="launch-card"
      data-launch-state={state}
      className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      {state === "offer" && (
        <>
          <h2 className="text-base font-semibold text-slate-900">Launch my site</h2>
          <p className="mt-1 text-sm text-slate-500">
            Happy with your free starter build? Launch it and our team will polish it and
            set it live{offer?.amountLabel ? ` for a one-time ${offer.amountLabel}` : ""}.
          </p>
          {returned === "cancelled" && (
            <p className="mt-2 text-xs text-slate-400">No payment was made. You can launch whenever you&apos;re ready.</p>
          )}
          {error && (
            <p role="alert" className="mt-2 text-sm text-red-600">
              {error}
            </p>
          )}
          <button
            type="button"
            data-testid="launch-button"
            disabled={isPending}
            onClick={launch}
            className="mt-4 inline-flex items-center rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {isPending ? "Opening checkout…" : "Launch my site"}
          </button>
        </>
      )}
      {state === "confirming" && (
        <>
          <h2 className="text-base font-semibold text-slate-900">Confirming your payment</h2>
          <p className="mt-1 text-sm text-slate-500">
            We&apos;re waiting for confirmation from our payment processor. This usually takes a few
            seconds. This page updates on its own.
          </p>
        </>
      )}
      {state === "paid" && (
        <>
          <h2 className="text-base font-semibold text-emerald-700">Payment received</h2>
          <p className="mt-1 text-sm text-slate-500">
            Thank you. Your free starter build is in our team&apos;s polish queue. You can keep previewing
            it here.
          </p>
        </>
      )}
      {state === "held" && (
        <>
          <h2 className="text-base font-semibold text-slate-900">We&apos;ll be in touch</h2>
          <p className="mt-1 text-sm text-slate-500">{HOLD_NEUTRAL_MESSAGE}</p>
        </>
      )}
    </div>
  );
}
