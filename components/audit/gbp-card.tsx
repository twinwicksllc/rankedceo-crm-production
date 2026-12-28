"use client";

// =============================================================================
// Google Business Profile card (A3)
// Plain-language result of the GBP / NAP / review analysis. Hidden by the
// caller when the audit has no `gbp` (older reports, or the Maps lookup was off).
// =============================================================================

import { useOnboardingTheme } from "@/app/get-started/theme-context";
import type { GbpAnalysis } from "@/lib/waas/services/audit-engine/gbp-analysis";
import {
  gbpStatusLabel,
  gbpSummaryLines,
} from "@/lib/waas/services/audit-engine/gbp-summary";

interface GbpCardProps {
  gbp?: GbpAnalysis | null;
}

function scoreColor(score: number | null): string {
  if (score === null) return "#94a3b8";
  if (score >= 80) return "#16a34a";
  if (score >= 50) return "#d97706";
  return "#dc2626";
}

function scoreSubLabel(gbp: GbpAnalysis | null | undefined): string {
  if (!gbp) return "NOT MEASURED";
  if (!gbp.found || !gbp.place) return "NOT IN TOP MAPS";
  if (gbp.score === null) return "SCORE UNAVAILABLE";
  return "PROFILE SCORE";
}

export function GbpCard({ gbp }: GbpCardProps) {
  const { theme } = useOnboardingTheme();
  const isLight = theme === "light";
  const statusLabel = gbpStatusLabel(gbp);
  const isFound = Boolean(gbp?.found && gbp?.place);
  const lines = gbp
    ? gbpSummaryLines(gbp)
    : ["Google Business Profile data was not measured in this audit."];
  const score = gbp?.score ?? null;
  const subLabel = scoreSubLabel(gbp);

  return (
    <div
      style={{
        display: "flex",
        gap: 18,
        alignItems: "flex-start",
        flexWrap: "wrap",
        padding: "16px 18px",
        borderRadius: 12,
        background: isLight ? "rgba(15,23,42,0.04)" : "rgba(255,255,255,0.04)",
        border: isLight
          ? "1px solid rgba(15,23,42,0.14)"
          : "1px solid rgba(255,255,255,0.08)",
      }}
    >
      <div
        style={{ minWidth: 96, textAlign: "center" }}
        aria-label={
          score === null
            ? `Google Business Profile: ${statusLabel}`
            : `Profile score ${score} out of 100`
        }
      >
        <div
          style={{
            fontSize: "2rem",
            fontWeight: 800,
            lineHeight: 1,
            color: scoreColor(score),
          }}
        >
          {score === null ? "—" : score}
        </div>
        <div
          style={{
            marginTop: 4,
            fontSize: "0.7rem",
            fontWeight: 700,
            letterSpacing: "0.05em",
            color: isLight ? "rgba(15,23,42,0.6)" : "rgba(255,255,255,0.5)",
          }}
        >
          {subLabel}
        </div>
      </div>

      <div style={{ flex: 1, minWidth: 220 }}>
        <div
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            marginBottom: 10,
            padding: "4px 10px",
            borderRadius: 999,
            fontSize: "0.75rem",
            fontWeight: 700,
            background: isFound
              ? isLight
                ? "rgba(22,163,74,0.12)"
                : "rgba(34,197,94,0.16)"
              : isLight
                ? "rgba(15,23,42,0.08)"
                : "rgba(255,255,255,0.08)",
            border: isFound
              ? "1px solid rgba(34,197,94,0.35)"
              : isLight
                ? "1px solid rgba(15,23,42,0.16)"
                : "1px solid rgba(255,255,255,0.16)",
            color: isFound
              ? isLight
                ? "#15803d"
                : "#86efac"
              : isLight
                ? "#475569"
                : "rgba(255,255,255,0.72)",
          }}
        >
          {statusLabel}
        </div>

        <ul
          style={{
            margin: 0,
            paddingLeft: 18,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            fontSize: "0.9rem",
            color: isLight ? "#1e293b" : "rgba(255,255,255,0.88)",
          }}
        >
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
