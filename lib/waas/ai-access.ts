// =============================================================================
// lib/waas/ai-access.ts
// Free-build-first funnel (job F7): AI is behind payment.
//
// The free starter build is deterministic Tier 1 only. Tier 2 (Gemini
// enhancement) and the client-facing AI tools (rewrite, section regenerate,
// variant regenerate) unlock once a tenant has paid for the launch
// (funnel_stage `paid_in_polish_queue`) or is live. A tenant whose status is
// already `active` is also unlocked, so live customers keep their tools before
// migration 037 (the funnel_stage column) has been applied and backfilled.
//
// Fails closed: a missing tenant, a query error or an unknown stage all mean
// locked. Admin-side AI (operator tools) is not gated here.
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";

export const AI_UNLOCK_STAGES: readonly string[] = [
  "paid_in_polish_queue",
  "live",
];

export const AI_LOCKED_MESSAGE =
  "AI tools unlock when you launch your site. Your free starter build includes manual editing.";

export function isAiUnlocked(input: {
  funnelStage?: string | null;
  tenantStatus?: string | null;
}): boolean {
  if (input.tenantStatus === "active") return true;
  return (
    typeof input.funnelStage === "string" &&
    AI_UNLOCK_STAGES.includes(input.funnelStage)
  );
}

type Row = { funnel_stage?: string | null; status?: string | null };
type QueryResult = {
  data: Row | null;
  error: { message: string; code?: string } | null;
};

/** The slice of the Supabase client this needs, so tests can fake it. */
export interface AiAccessClient {
  from(table: "tenants"): {
    select(columns: string): {
      eq(
        column: "id",
        value: string,
      ): { maybeSingle(): PromiseLike<QueryResult> };
    };
  };
}

export type AiAccess = {
  unlocked: boolean;
  reason: "unlocked" | "locked" | "error";
};

function isMissingFunnelColumn(e: { message: string; code?: string }): boolean {
  return (
    e.code === "42703" ||
    e.code === "PGRST204" ||
    /funnel_stage/i.test(e.message)
  );
}

export async function getTenantAiAccess(
  rawClient: AiAccessClient | SupabaseClient,
  tenantId: string,
): Promise<AiAccess> {
  const client = rawClient as AiAccessClient;
  try {
    let res = await client
      .from("tenants")
      .select("funnel_stage, status")
      .eq("id", tenantId)
      .maybeSingle();

    // Before migration 037 the column does not exist: fall back to status only.
    if (res.error && isMissingFunnelColumn(res.error)) {
      res = await client
        .from("tenants")
        .select("status")
        .eq("id", tenantId)
        .maybeSingle();
    }
    if (res.error || !res.data) return { unlocked: false, reason: "error" };

    return isAiUnlocked({
      funnelStage: res.data.funnel_stage,
      tenantStatus: res.data.status,
    })
      ? { unlocked: true, reason: "unlocked" }
      : { unlocked: false, reason: "locked" };
  } catch {
    return { unlocked: false, reason: "error" };
  }
}
