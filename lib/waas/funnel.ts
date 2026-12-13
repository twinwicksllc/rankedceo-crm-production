// =============================================================================
// lib/waas/funnel.ts
// Free-build-first funnel stage (migration 037, job F1).
//
//   (null) -> onboarded -> free_build_ready -> paid_in_polish_queue -> live
//
// `tenants.status` is NOT changed by this module. The stage is a separate
// column so the public host resolver, lead form and booking mode (all keyed on
// status = 'active') are untouched.
//
// advanceFunnelStage is forward-only and idempotent: asking for the stage a
// tenant is already at (or any earlier one) is a no-op, never an error. Forward
// moves may skip stages (an old tenant can go straight to `live`).
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import type { WaasFunnelStage } from "./types";

export type { WaasFunnelStage };

// Order matters: a stage may only be replaced by a later one.
export const WAAS_FUNNEL_STAGES: readonly WaasFunnelStage[] = [
  "onboarded",
  "free_build_ready",
  "paid_in_polish_queue",
  "live",
];

export const WAAS_FUNNEL_STAGE_LABELS: Record<WaasFunnelStage, string> = {
  onboarded: "Onboarded",
  free_build_ready: "Free build ready",
  paid_in_polish_queue: "Paid, in polish queue",
  live: "Live",
};

/** Narrow an unknown DB value; anything unexpected (or a pre-migration row) is null. */
export function parseFunnelStage(value: unknown): WaasFunnelStage | null {
  return typeof value === "string" &&
    (WAAS_FUNNEL_STAGES as readonly string[]).includes(value)
    ? (value as WaasFunnelStage)
    : null;
}

function rank(stage: WaasFunnelStage | null): number {
  return stage === null ? -1 : WAAS_FUNNEL_STAGES.indexOf(stage);
}

/** True only when `to` is strictly later than `from` (null counts as before every stage). */
export function isForwardMove(
  from: WaasFunnelStage | null,
  to: WaasFunnelStage,
): boolean {
  return rank(to) > rank(from);
}

/** Stages that may be replaced by `to`: NULL plus every earlier stage. */
export function stagesBefore(to: WaasFunnelStage): WaasFunnelStage[] {
  return WAAS_FUNNEL_STAGES.slice(0, WAAS_FUNNEL_STAGES.indexOf(to));
}

export type AdvanceFunnelResult =
  | { ok: true; changed: boolean; stage: WaasFunnelStage }
  | { ok: false; reason: "invalid_stage" | "column_missing" | "db_error"; error?: string };

// The slice of the Supabase query builder this helper needs, so tests can fake it
// and callers can pass any admin client.
interface UpdateBuilder {
  eq(column: string, value: string): UpdateBuilder;
  or(filter: string): UpdateBuilder;
  select(columns: string): PromiseLike<{
    data: unknown[] | null;
    error: { message: string; code?: string } | null;
  }>;
}
export interface FunnelClient {
  from(table: "tenants"): { update(values: Record<string, unknown>): UpdateBuilder };
}

/**
 * Move a tenant forward to `to`. One conditional UPDATE: it matches only when the
 * stored stage is NULL or earlier than `to`, so concurrent callers and webhook
 * replays cannot move a tenant backward, and the second of two identical calls
 * changes nothing (`changed: false`). `funnel_stage_updated_at` is written only
 * when the stage actually changes.
 *
 * Before migration 037 is applied the column does not exist; that returns
 * `column_missing` instead of throwing, so wiring this in ahead of the SQL is safe.
 */
export async function advanceFunnelStage(
  rawClient: FunnelClient | SupabaseClient,
  tenantId: string,
  to: WaasFunnelStage,
  extra: Record<string, unknown> = {},
): Promise<AdvanceFunnelResult> {
  const client = rawClient as FunnelClient;
  if (!parseFunnelStage(to)) return { ok: false, reason: "invalid_stage" };

  const earlier = stagesBefore(to);
  const filter = ["funnel_stage.is.null"]
    .concat(earlier.length ? [`funnel_stage.in.(${earlier.join(",")})`] : [])
    .join(",");

  let data: unknown[] | null;
  let error: { message: string; code?: string } | null;
  try {
    ({ data, error } = await client
      .from("tenants")
      .update({
        ...extra,
        funnel_stage: to,
        funnel_stage_updated_at: new Date().toISOString(),
      })
      .eq("id", tenantId)
      .or(filter)
      .select("id"));
  } catch (e) {
    // Never throw into a caller's request: report it instead.
    return {
      ok: false,
      reason: "db_error",
      error: e instanceof Error ? e.message : String(e),
    };
  }

  if (error) {
    const missing =
      error.code === "42703" ||
      error.code === "PGRST204" ||
      /funnel_stage/i.test(error.message);
    return missing
      ? { ok: false, reason: "column_missing", error: error.message }
      : { ok: false, reason: "db_error", error: error.message };
  }
  return { ok: true, changed: (data?.length ?? 0) > 0, stage: to };
}

/**
 * Read a tenant's funnel stage. Null when the tenant has no stage yet, the column
 * is missing (before migration 037), or the read fails: a display read must never throw.
 */
export async function getFunnelStage(
  client: SupabaseClient,
  tenantId: string,
): Promise<WaasFunnelStage | null> {
  try {
    const { data, error } = await client
      .from("tenants")
      .select("funnel_stage")
      .eq("id", tenantId)
      .maybeSingle();
    if (error) return null;
    return parseFunnelStage((data as { funnel_stage?: unknown } | null)?.funnel_stage);
  } catch {
    return null;
  }
}
