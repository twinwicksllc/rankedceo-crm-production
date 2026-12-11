// RankedCEO WaaS — Shared admin utilities (no 'use server' — helpers only)
import { createClient } from "@supabase/supabase-js";

/**
 * Max client-initiated regenerations per tenant (beyond the initial
 * selection). Lives here (not in client-review.ts) because that file has a
 * top-level "use server" directive, which only allows exporting async
 * functions — exporting a plain const from a server-actions module breaks
 * the module's client/SSR bundling under Turbopack.
 */
export const CLIENT_REGEN_DEFAULT_QUOTA = 3;

/**
 * Service-role client for the WaaS database (`rankedceo-waas`), used by every
 * admin action in this folder.
 *
 * Data boundary (E3 / DEC-0025): all tables these actions touch (`tenants`,
 * `tenant_site_*`, `tenant_variant_regenerations`, `domain_requests`, `leads`,
 * `site_templates`, `audits`) live in the WaaS project. This used to read
 * NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY, which in production
 * point at the CRM project, so admin reads and writes went to stale CRM copies
 * of the WaaS tables (and writes such as the review-token upsert failed with a
 * foreign-key violation because the tenant does not exist there).
 *
 * What stays on the CRM project, on purpose: Supabase Auth and the admin
 * sign-in gate (`app/admin/layout.tsx`, `lib/auth/admin.ts`) and the operator
 * identity lookups via `@/lib/supabase/server` in `_versioning.ts` and
 * `site-settings.ts`. Those read the signed-in session, not WaaS data.
 *
 * Throws when the WaaS variables are missing so a misconfigured environment
 * fails visibly instead of writing somewhere else.
 */
export function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error(
      "WaaS Supabase admin env vars not set (NEXT_PUBLIC_WAAS_SUPABASE_URL, WAAS_SUPABASE_SERVICE_ROLE_KEY)",
    );
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export interface ActionResult<T = null> {
  success: boolean;
  data?: T;
  error?: string;
}

export function parseMissingTenantColumn(msg: string): string | null {
  const match = msg.match(/column "([^"]+)" of relation "tenants"/);
  return match ? match[1] : null;
}

export function isPendingReviewEnumError(msg: string): boolean {
  return (
    msg.includes("invalid input value for enum") &&
    msg.includes("pending_review")
  );
}

export function isMissingSchemaTable(msg: string): boolean {
  return (
    msg.includes("relation") &&
    (msg.includes("does not exist") || msg.includes("undefined")) &&
    msg.includes("waas")
  );
}
