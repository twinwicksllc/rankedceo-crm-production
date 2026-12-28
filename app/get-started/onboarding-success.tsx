"use client";

// =============================================================================
// RankedCEO Website Builder — Onboarding Success Screen
// Shows confirmation, timeline and portal link — NO auto-redirect.
// The /edit portal requires a fully-built site (up to 48h after submission).
// =============================================================================

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useIsClient } from "@/hooks/use-is-client";
import { AdvantagePointHeader } from "@/components/advantagepoint/header";
import type { WaasPackageTier } from "@/lib/waas/types";
import { getPortalUrl } from "@/lib/waas/portal-url";
import { copyTextToClipboard } from "@/lib/waas/clipboard";

interface Props {
  businessName: string;
  tier: WaasPackageTier;
  reviewToken: string | null;
  /** True only when the confirmation email was really sent. */
  emailSent?: boolean;
  /** Address it was sent to (shown only when emailSent). */
  emailRecipient?: string | null;
}

const TIER_LABELS: Record<WaasPackageTier, string> = {
  hosting_only: "Hosting Only",
  hosting: "Hosting",
  standard: "Standard",
  premium: "Premium",
};

const CONFETTI_COLORS = ["#3B82F6", "#8B5CF6", "#10B981", "#F59E0B", "#EF4444"];

/** Random positions/timings for the confetti pieces (generated once per mount). */
function createConfettiParticles(count: number): React.CSSProperties[] {
  return Array.from({ length: count }, (_, i) => ({
    left: `${Math.random() * 100}%`,
    top: `${-10 + Math.random() * 20}%`,
    backgroundColor: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    animationDelay: `${Math.random() * 2}s`,
    animationDuration: `${1.5 + Math.random() * 2}s`,
    transform: `rotate(${Math.random() * 360}deg)`,
  }));
}

export function OnboardingSuccess({
  businessName,
  tier,
  reviewToken,
  emailSent = false,
  emailRecipient = null,
}: Props) {
  const isClient = useIsClient();
  const [confettiDone, setConfettiDone] = useState(false);
  const showConfetti = isClient && !confettiDone;
  // Only rendered once `useIsClient()` is true (after hydration), so the random
  // values never reach server-rendered markup.
  const [confettiParticles] = useState(() => createConfettiParticles(24));

  useEffect(() => {
    const t = setTimeout(() => setConfettiDone(true), 4000);
    return () => clearTimeout(t);
  }, []);

  const steps = [
    emailSent
      ? { icon: "📧", label: "Confirmation email sent", time: "Just now" }
      : { icon: "✅", label: "Your answers are saved", time: "Just now" },
    { icon: "🏗️", label: "Your free starter build is being prepared", time: "In progress" },
    { icon: "👀", label: "Preview it in your portal", time: "Any time" },
    { icon: "🚀", label: "Our team polishes and launches it", time: "When you're ready" },
  ];

  // Build the portal link — only shown as a button, never auto-navigated.
  // getPortalUrl returns an absolute link on the website-builder host and
  // returns null unless the value is a genuine review token, so this page never
  // offers a button that is certain to 404 (for example when the token write
  // fell back to a tenant ID).
  const portalHref = getPortalUrl(reviewToken);
  const [linkCopied, setLinkCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const handleCopyLink = async () => {
    if (!portalHref) return;
    const ok = await copyTextToClipboard(portalHref);
    setCopyFailed(!ok);
    setLinkCopied(ok);
    if (ok) setTimeout(() => setLinkCopied(false), 2000);
  };

  return (
    <div className="relative flex flex-col flex-1">
      <AdvantagePointHeader variant="onboarding" />

      {/* Confetti particles kept strictly behind foreground copy (z-0) so they
          never overlap or reduce the contrast of confirmation text. */}
      {showConfetti && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 overflow-hidden z-0"
        >
          {confettiParticles.map((p, i) => (
            <div
              key={i}
              className="absolute w-2 h-2 rounded-sm animate-bounce opacity-80"
              style={p}
            />
          ))}
        </div>
      )}

      <div className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-12">
        <div className="w-full max-w-lg text-center">
          {/* Success icon (static glow ring, no expanding ping overlay) */}
          <div className="relative inline-flex items-center justify-center w-24 h-24 mb-6">
            <div
              aria-hidden="true"
              className="absolute -inset-2 rounded-full bg-emerald-500/15"
            />
            <div className="relative w-24 h-24 rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 flex items-center justify-center shadow-2xl shadow-emerald-500/30">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                <path
                  d="M8 20l8 8 16-16"
                  stroke="white"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold text-slate-900 dark:text-white mb-3">
            You&apos;re in! 🎉
          </h1>
          <p className="text-slate-600 dark:text-white/75 text-base sm:text-lg leading-relaxed mb-2">
            <strong className="text-slate-900 dark:text-white">
              {businessName || "Your business"}
            </strong>{" "}
            is in. This is your free starter build: our team polishes and
            launches it when you&apos;re ready.
          </p>
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-blue-500/10 border border-blue-500/25 mb-8">
            <span className="text-blue-700 dark:text-blue-400 text-sm font-semibold">
              {TIER_LABELS[tier]} Plan
            </span>
            <span className="text-slate-400 dark:text-white/40 text-sm">•</span>
            <span className="text-slate-600 dark:text-white/70 text-sm">
              Free starter build
            </span>
          </div>

          {/* Email notice */}
          <div className="mb-6 p-4 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/20">
            <div className="flex items-center justify-center gap-2">
              <svg
                width="16"
                height="16"
                viewBox="0 0 16 16"
                fill="none"
                className="shrink-0 text-emerald-600 dark:text-emerald-400"
              >
                <rect
                  x="1"
                  y="3"
                  width="14"
                  height="10"
                  rx="2"
                  stroke="currentColor"
                  strokeWidth="1.5"
                />
                <path
                  d="M1 5l7 5 7-5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              <p className="text-emerald-800 dark:text-emerald-300 text-sm font-medium">
                {emailSent
                  ? emailRecipient
                    ? `Check your email: a confirmation was sent to ${emailRecipient}.`
                    : "Check your email: a confirmation has been sent to you."
                  : "Save your portal link below. It is your way back in."}
              </p>
            </div>
          </div>

          {/* Timeline */}
          <div className="rounded-2xl bg-white/90 dark:bg-white/5 border border-slate-200 dark:border-white/10 backdrop-blur-xl p-6 mb-8 text-left">
            <h3 className="text-slate-900 dark:text-white font-semibold text-sm mb-5 uppercase tracking-wider">
              What happens next
            </h3>
            <div className="space-y-4">
              {steps.map((step, i) => (
                <div key={i} className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-xl bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 flex items-center justify-center text-lg shrink-0">
                    {step.icon}
                  </div>
                  <div className="flex-1">
                    <p className="text-slate-900 dark:text-white text-sm font-medium">
                      {step.label}
                    </p>
                  </div>
                  <span className="text-slate-500 dark:text-white/50 text-xs shrink-0">
                    {step.time}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Portal access note — shown only when token is available */}
          {portalHref && (
            <div className="mb-6 p-4 rounded-xl bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/20 text-left">
              <p className="text-blue-800 dark:text-blue-300 text-xs font-medium mb-1 flex items-center gap-1.5">
                <svg
                  width="14"
                  height="14"
                  viewBox="0 0 14 14"
                  fill="none"
                  className="shrink-0"
                >
                  <circle
                    cx="7"
                    cy="7"
                    r="6"
                    stroke="currentColor"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M7 4.5v3.5M7 9.5v.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                Your portal link
              </p>
              <p className="text-blue-900/75 dark:text-blue-200/75 text-xs leading-relaxed">
                Your free starter build shows here as soon as it is ready. Open
                this link any time to see it and check progress. Bookmark it
                {emailSent ? " — we've also emailed it to you." : "."}
              </p>
              <div className="mt-3 flex items-center gap-2">
                <code
                  data-testid="portal-link-text"
                  className="min-w-0 flex-1 truncate rounded-lg bg-white dark:bg-black/20 border border-blue-200/80 dark:border-transparent px-3 py-2 text-[11px] text-blue-900 dark:text-blue-100"
                >
                  {portalHref}
                </code>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  data-testid="copy-portal-link"
                  className="shrink-0 rounded-lg border border-blue-300 dark:border-blue-400/30 px-3 py-2 text-xs font-medium text-blue-700 dark:text-blue-200 hover:bg-blue-100 dark:hover:bg-blue-500/10"
                >
                  {linkCopied ? "Copied" : "Copy link"}
                </button>
              </div>
              {copyFailed && (
                <p
                  data-testid="copy-portal-link-failed"
                  role="status"
                  className="mt-2 text-xs text-amber-700 dark:text-amber-200"
                >
                  Copying isn&apos;t available in this browser. Select the link
                  above and copy it by hand.
                </p>
              )}
            </div>
          )}

          {/* CTA buttons */}
          <div className="flex flex-col sm:flex-row gap-3">
            <Link
              href="/"
              className="flex-1 h-12 rounded-xl border border-slate-300 dark:border-white/15 text-slate-700 dark:text-white/75 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-white/30 font-medium text-sm transition-all flex items-center justify-center"
            >
              ← Back to Home
            </Link>

            {portalHref ? (
              <a
                href={portalHref}
                className="flex-1 h-12 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 text-white font-semibold text-sm hover:from-blue-500 hover:to-violet-500 transition-all shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="1.5"
                    y="1.5"
                    width="13"
                    height="13"
                    rx="2.5"
                    stroke="white"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M5 8h6M9 6l2 2-2 2"
                    stroke="white"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                Open My Portal
              </a>
            ) : (
              <a
                href="mailto:support@rankedceo.com"
                className="flex-1 h-12 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 text-white font-semibold text-sm hover:from-blue-500 hover:to-violet-500 transition-all shadow-lg shadow-blue-500/25 flex items-center justify-center gap-2"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect
                    x="1"
                    y="3"
                    width="14"
                    height="10"
                    rx="2"
                    stroke="white"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M1 5l7 5 7-5"
                    stroke="white"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                Contact Support
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
