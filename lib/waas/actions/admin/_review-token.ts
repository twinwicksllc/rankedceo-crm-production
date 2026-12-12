// RankedCEO WaaS — Client review token minting (no 'use server' — internal).
//
// This used to be an exported action in client-review.ts, which made it a
// publicly invocable server action: anyone who knew a tenant ID could call it
// and be handed that tenant's portal token. It now lives in a plain module so
// it can only be imported by server code (onboarding, the audit create-tenant
// route, the admin pages and lifecycle actions). A test pins this down.
//
// Contract: returns { success: true, data: <token> } only when a token is
// stored for the tenant and was read back from the database. Every failure is
// { success: false } — it never falls back to the tenant ID.

import type { SupabaseClient } from "@supabase/supabase-js";
import { getAdminClient } from "./_shared";
import type { ActionResult } from "./_shared";
import { generateReviewToken } from "./_versioning";
import { isReviewToken } from "@/lib/waas/portal-url";

const TABLE = "tenant_site_config";
export const REVIEW_TOKEN_ERROR = "Could not create the client review link.";

type ConfigRead =
  | { ok: true; exists: boolean; token: string | null }
  | { ok: false };

async function readConfig(
  supabase: SupabaseClient,
  tenantId: string,
): Promise<ConfigRead> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("client_review_token")
    .eq("tenant_id", tenantId)
    .maybeSingle();
  if (error) {
    console.error("[ensureClientReviewToken] read failed:", {
      tenantId,
      code: error.code,
      message: error.message,
    });
    return { ok: false };
  }
  const token = (data as { client_review_token?: string | null } | null)
    ?.client_review_token;
  return {
    ok: true,
    exists: data !== null,
    token: typeof token === "string" && token.length > 0 ? token : null,
  };
}

/**
 * Return the tenant's review token, creating it if missing. Idempotent and safe
 * to call concurrently: the write only fills an empty token, and the stored
 * value is read back and returned, so two callers always agree.
 *
 * `client` is injectable for tests; production callers pass nothing.
 */
export async function ensureClientReviewToken(
  tenantId: string,
  client?: SupabaseClient,
): Promise<ActionResult<string>> {
  const fail = (): ActionResult<string> => ({
    success: false,
    error: REVIEW_TOKEN_ERROR,
  });
  try {
    const supabase = client ?? (getAdminClient() as unknown as SupabaseClient);

    const before = await readConfig(supabase, tenantId);
    if (!before.ok) return fail();
    // An existing token is returned as is, whatever its format: rotating it
    // would break links that are already out.
    if (before.token) return { success: true, data: before.token };

    const newToken = generateReviewToken();
    if (!isReviewToken(newToken)) {
      console.error("[ensureClientReviewToken] generated token has a bad shape");
      return fail();
    }

    if (before.exists) {
      // Only fill an empty token (NULL or ''), so a concurrent writer that
      // stored a real token in the meantime is never overwritten.
      const { error } = await supabase
        .from(TABLE)
        .update({
          client_review_token: newToken,
          updated_at: new Date().toISOString(),
        })
        .eq("tenant_id", tenantId)
        .or("client_review_token.is.null,client_review_token.eq.");
      if (error) {
        console.error("[ensureClientReviewToken] update failed:", {
          tenantId,
          code: error.code,
          message: error.message,
          hint: error.hint,
        });
        return fail();
      }
    } else {
      const { error } = await supabase.from(TABLE).insert({
        tenant_id: tenantId,
        active_sections_json: [],
        client_review_token: newToken,
      });
      // 23505: another request created the row first. Read back below.
      if (error && error.code !== "23505") {
        console.error("[ensureClientReviewToken] insert failed:", {
          tenantId,
          code: error.code,
          message: error.message,
          hint: error.hint,
        });
        return fail();
      }
    }

    // Read back: success means a token is really stored, not that a write
    // call returned without an error.
    const after = await readConfig(supabase, tenantId);
    if (!after.ok || !after.token) {
      console.error("[ensureClientReviewToken] token not stored after write", {
        tenantId,
      });
      return fail();
    }
    return { success: true, data: after.token };
  } catch (err) {
    console.error("[ensureClientReviewToken] unexpected error:", err);
    return fail();
  }
}
