// =============================================================================
// Saving a tenant's analytics IDs (B7) without overwriting other brand_config
// changes. Reads the row, merges only brand_config.analytics, and writes back
// only if the row's updated_at is unchanged since the read (the same guard the
// client edit save uses). If another writer got in between, it re-reads and
// tries again; after a few tries it reports a conflict instead of overwriting.
// The client is a minimal interface so tests can pass a fake.
// =============================================================================

import {
  updateIfUnchanged,
  type GuardedClient,
} from "@/lib/waas/sections/guarded-write";
import type { TenantAnalytics } from "@/lib/waas/analytics";

export interface TenantReadClient {
  from(table: string): {
    select(columns: string): {
      eq(
        column: string,
        value: string,
      ): {
        single(): PromiseLike<{
          data: unknown;
          error: { message: string } | null;
        }>;
      };
    };
  };
}

export type SaveAnalyticsResult =
  | { status: "saved"; slug: string }
  | { status: "not_found" }
  | { status: "conflict" }
  | { status: "error"; message: string };

export async function saveTenantAnalytics(
  client: TenantReadClient & GuardedClient,
  tenantId: string,
  analytics: TenantAnalytics,
  options: { attempts?: number; now?: () => string } = {},
): Promise<SaveAnalyticsResult> {
  const attempts = options.attempts ?? 3;
  const now = options.now ?? (() => new Date().toISOString());

  for (let i = 0; i < attempts; i++) {
    const { data, error } = await client
      .from("tenants")
      .select("brand_config, slug, updated_at")
      .eq("id", tenantId)
      .single();
    if (error || !data) return { status: "not_found" };
    const row = data as {
      brand_config: Record<string, unknown> | null;
      slug: string;
      updated_at: string | null;
    };

    const merged = { ...(row.brand_config ?? {}), analytics };
    const result = await updateIfUnchanged(
      client,
      "tenants",
      tenantId,
      { brand_config: merged },
      row.updated_at,
      now(),
    );
    if (result.status === "written") return { status: "saved", slug: row.slug };
    if (result.status === "error") {
      return { status: "error", message: result.message };
    }
    // conflict: someone else changed the row; read it again and retry
  }
  return { status: "conflict" };
}

export type SaveBothResult =
  | { status: "saved"; slug: string; crmCopy: "saved" | "missing" }
  | { status: "waas_not_found" }
  | { status: "conflict"; project: "waas" | "crm" }
  | {
      status: "error";
      project: "waas" | "crm";
      message: string;
      waasSaved: boolean;
    };

// Until the client switch (E3) ends the DEC-0025 split, live sites read the
// WaaS project while the admin dashboard reads the CRM copy. Write the WaaS
// copy first (it is what visitors see); if that fails, stop without touching
// the CRM copy. Each write has its own updated_at guard. A tenant missing from
// the CRM project is reported, not treated as a failure.
export async function saveTenantAnalyticsBoth(
  waas: TenantReadClient & GuardedClient,
  crm: TenantReadClient & GuardedClient,
  tenantId: string,
  analytics: TenantAnalytics,
  options: { attempts?: number; now?: () => string } = {},
): Promise<SaveBothResult> {
  const w = await saveTenantAnalytics(waas, tenantId, analytics, options);
  if (w.status === "not_found") return { status: "waas_not_found" };
  if (w.status === "conflict") return { status: "conflict", project: "waas" };
  if (w.status === "error") {
    return {
      status: "error",
      project: "waas",
      message: w.message,
      waasSaved: false,
    };
  }
  const c = await saveTenantAnalytics(crm, tenantId, analytics, options);
  if (c.status === "saved")
    return { status: "saved", slug: w.slug, crmCopy: "saved" };
  if (c.status === "not_found")
    return { status: "saved", slug: w.slug, crmCopy: "missing" };
  if (c.status === "conflict") return { status: "conflict", project: "crm" };
  return {
    status: "error",
    project: "crm",
    message: c.message,
    waasSaved: true,
  };
}
