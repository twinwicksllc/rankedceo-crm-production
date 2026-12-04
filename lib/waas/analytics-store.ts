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
