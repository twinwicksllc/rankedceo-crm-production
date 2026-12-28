// =============================================================================
// app/edit/[reviewToken]/build-status.ts
// Pure starter-build completion and launch-journey helpers (no JSX, no I/O).
// Re-exported by status-strip.tsx for backwards compatibility.
// =============================================================================

import type { TenantPortalSiteStatus } from "@/lib/waas/actions/client-edit";

export type StepState = "complete" | "active" | "pending";

export interface JourneyStep {
  key: string;
  label: string;
  state: StepState;
  date: string | null; // ISO timestamp if completed
  sla: string; // shown when pending
  /** Label shown when `state === "active"` (defaults to "In progress"). */
  activeLabel?: string;
  /** Fallback label shown when `state === "complete"` and `date` is null. */
  completeLabel?: string;
}

const BUILD_READY_FUNNEL_STAGES = new Set([
  "free_build_ready",
  "paid_in_polish_queue",
  "live",
]);

/**
 * Single source of truth for whether the client's starter build has finished
 * and is ready to preview/edit. Checks both `initialBuildCompletedAt` and
 * `funnelStage` (`free_build_ready` or later) so the portal never stays stuck
 * at "In progress" after the build finishes.
 */
export function isStarterBuildReady(
  status:
    | Pick<
        TenantPortalSiteStatus,
        "initialBuildCompletedAt" | "funnelStage" | "tenantStatus"
      >
    | null
    | undefined,
): boolean {
  if (!status) return false;
  if (status.initialBuildCompletedAt) return true;
  if (
    typeof status.funnelStage === "string" &&
    BUILD_READY_FUNNEL_STAGES.has(status.funnelStage)
  ) {
    return true;
  }
  if (status.tenantStatus === "active") return true;
  return false;
}

/**
 * Derive the 4-stage launch journey steps from `TenantPortalSiteStatus`.
 */
export function buildJourneySteps(s: TenantPortalSiteStatus): JourneyStep[] {
  const buildReady = isStarterBuildReady(s);
  const isLive =
    (s.tenantStatus === "active" && s.approvalLocked) ||
    s.funnelStage === "live";
  // A site approved before F3 or already in the paid polish queue counts as launched.
  const launched =
    Boolean(s.approvalAt) ||
    isLive ||
    s.funnelStage === "paid_in_polish_queue";

  return [
    {
      key: "signup",
      label: "Signed Up",
      state: "complete",
      date: s.tenantCreatedAt,
      sla: "",
      completeLabel: "Done",
    },
    {
      key: "built",
      label: "Free Starter Build",
      state: buildReady ? "complete" : "active",
      date: s.initialBuildCompletedAt,
      sla: "~2 min",
      activeLabel: "In progress",
      completeLabel: "Ready",
    },
    {
      key: "launch",
      label: "Launch",
      // While held the launch path is paused: neutral, never "ready".
      state: launched
        ? "complete"
        : s.launchHeld
          ? "pending"
          : buildReady
            ? "active"
            : "pending",
      date: s.approvalAt,
      sla: s.launchHeld ? "" : "When you\u2019re ready",
      activeLabel: "Ready",
      completeLabel:
        s.funnelStage === "paid_in_polish_queue"
          ? "In polish queue"
          : "Launched",
    },
    {
      key: "live",
      label: "Live",
      state: isLive ? "complete" : launched ? "active" : "pending",
      date: null, // no dedicated column
      sla: "",
      activeLabel: "Preparing",
      completeLabel: "Live",
    },
  ];
}
