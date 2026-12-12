// Server-side helpers for the onboarding abuse guard (F8). Not a "use server"
// file: these are internal helpers, not callable actions.
import { headers } from "next/headers";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clientIpFromHeaders } from "@/lib/waas/services/tenant-lead-guard";
import {
  hashOnboardingIp,
  ONBOARDING_META_KEY,
  ONBOARDING_WINDOW_MS,
} from "@/lib/waas/services/onboarding-guard";

/** Hash of the caller's IP, or null when it cannot be determined. */
export async function currentIpHash(): Promise<string | null> {
  try {
    const h = await headers();
    return hashOnboardingIp(clientIpFromHeaders((n) => h.get(n)));
  } catch {
    return null;
  }
}

export function metaPath(): string {
  return `brand_config->${ONBOARDING_META_KEY}->>ip_hash`;
}

interface CountFilters {
  ipHash?: string | null;
  email?: string | null;
  auditId?: string | null;
  /** Count only tenants that finished onboarding (submit-time caps). */
  completedOnly?: boolean;
  /** Ignore this tenant (a retry of its own submit). */
  excludeTenantId?: string | null;
}

/**
 * Count tenants matching one dimension within the window. BEST-EFFORT:
 * count-then-insert, not an atomic reservation, so a burst of parallel requests
 * can overshoot a cap. Accepted for F8 (a brake on casual abuse, no schema
 * change); an atomic DB claim is a possible later job if abuse shows up.
 * Returns 0 when the
 * dimension is unknown or the query fails: a counting problem must never block
 * a real customer (the caps are a brake on abuse, not a gate).
 */
export async function countTenants(
  supabase: SupabaseClient,
  dimension: "ip" | "email" | "audit",
  f: CountFilters,
): Promise<number> {
  const value =
    dimension === "ip" ? f.ipHash : dimension === "email" ? f.email : f.auditId;
  if (!value) return 0;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q: any = supabase
      .from("tenants")
      .select("id", { count: "exact", head: true });
    if (dimension === "ip") q = q.eq(metaPath(), value);
    else if (dimension === "email")
      q = q.ilike("submitted_by_email", value.replace(/[\\%_]/g, "\\$&"));
    else q = q.eq("source_audit_id", value);
    if (dimension !== "audit") {
      // Submit-time caps window on when the tenant completed onboarding, so a
      // tenant created long ago but submitted now still counts. Step-1 caps
      // window on creation.
      q = q.gte(
        f.completedOnly ? "onboarding_completed_at" : "created_at",
        new Date(Date.now() - ONBOARDING_WINDOW_MS).toISOString(),
      );
    }
    if (f.completedOnly) q = q.eq("onboarding_completed", true);
    if (f.excludeTenantId) q = q.neq("id", f.excludeTenantId);
    const { count, error } = await q;
    if (error) {
      console.warn(`[WaaS] onboarding guard count (${dimension}) failed: ${error.message}`);
      return 0;
    }
    return count ?? 0;
  } catch (e) {
    console.warn("[WaaS] onboarding guard count threw:", e);
    return 0;
  }
}
