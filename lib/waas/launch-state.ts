// =============================================================================
// lib/waas/launch-state.ts
// The two reads the launch card needs (funnel stage and review hold), for routes
// that don't load the full portal data (the Billing tab). Never throws: any
// problem reads as "no stage, not held", which hides the card instead of
// breaking the page.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { getFunnelStage } from "./funnel";
import { getReviewHold } from "./review-hold";
import type { WaasFunnelStage } from "./types";

export interface LaunchState {
  funnelStage: WaasFunnelStage | null;
  held: boolean;
}

export async function loadLaunchState(
  client: SupabaseClient,
  tenantId: string,
): Promise<LaunchState> {
  const [funnelStage, hold] = await Promise.all([
    getFunnelStage(client, tenantId),
    getReviewHold(client, tenantId),
  ]);
  return { funnelStage, held: hold.held };
}
