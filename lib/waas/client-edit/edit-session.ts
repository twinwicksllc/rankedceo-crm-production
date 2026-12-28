// =============================================================================
// lib/waas/client-edit/edit-session.ts
// Token validation, permission checks and session state helpers for the
// client self-service editor.
//
// All functions run server-side (no 'use client').
// Uses the WaaS admin client (service-role) since client edits are
// authenticated via review token, not a Supabase auth session.
// =============================================================================

import { createClient } from "@supabase/supabase-js";
import { createHash } from "crypto";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ClientEditPermissions {
  canEditText: boolean;
  canSwapImages: boolean;
  canChangeColors: boolean;
  canApprove: boolean;
  canUnaprove: boolean; // within grace period
  isLocked: boolean; // approval locked by admin or past grace window
}

export interface ClientEditSession {
  tenantId: string;
  slug: string;
  businessName: string;
  reviewToken: string;
  selectedVariantIndex: number | null;
  selectedTemplateSlug: string | null;
  brandConfig: Record<string, unknown>;
  permissions: ClientEditPermissions;
  editSessionStartedAt: string | null;
  approvalAt: string | null;
  approvalLocked: boolean;
}

export type EditSessionResult =
  | { ok: true; session: ClientEditSession }
  | {
      ok: false;
      reason: "not_found" | "locked" | "invalid_token" | "error";
      message: string;
    };

// ---------------------------------------------------------------------------
// Approval grace period (ms) — client can un-approve within this window
// ---------------------------------------------------------------------------

/** Columns selected from tenant_site_config in the tenant_id fallback lookup. */

export const APPROVAL_GRACE_PERIOD_MS = 60 * 60 * 1000; // 1 hour

// ---------------------------------------------------------------------------
// Hash a review token for storage (SHA-256, hex-encoded)
// Never store raw tokens in audit logs
// ---------------------------------------------------------------------------

export function hashReviewToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// ---------------------------------------------------------------------------
// Get admin Supabase client (same pattern as admin.ts)
// ---------------------------------------------------------------------------

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("WaaS Supabase admin env vars not set");
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// ---------------------------------------------------------------------------
// resolveClientEditSession
// Primary entry point — given a raw reviewToken, return a full edit session
// including all permissions the client currently has.
// ---------------------------------------------------------------------------

export async function resolveClientEditSession(
  reviewToken: string,
  client?: ReturnType<typeof getAdminClient>,
): Promise<EditSessionResult> {
  if (
    !reviewToken ||
    typeof reviewToken !== "string" ||
    reviewToken.length < 8
  ) {
    return {
      ok: false,
      reason: "invalid_token",
      message: "Invalid review token.",
    };
  }

  try {
    const supabase = client ?? getAdminClient();

    // 1. Resolve tenant from review token
    const { data: configRow, error: configErr } = await supabase
      .from("tenant_site_config")
      .select(
        `
        tenant_id,
        client_review_token,
        client_selected_template_slug,
        client_edit_session_started_at,
        client_approval_at,
        client_approval_locked
      `,
      )
      .eq("client_review_token", reviewToken)
      .single();

    if (configErr || !configRow) {
      // No tenant-ID fallback: every onboarded tenant has a stored review
      // token (see ensureClientReviewToken), so an unknown key is simply not
      // found. A dashed tenant UUID used to be accepted here; it is not any more.
      console.error(
        "[resolveClientEditSession] tenant_site_config query failed:",
        {
          hasError: !!configErr,
          errorCode: configErr?.code,
          errorMessage: configErr?.message,
          errorHint: configErr?.hint,
          rowExists: !!configRow,
          token: reviewToken?.slice(0, 8),
        },
      );
      return {
        ok: false,
        reason: "not_found",
        message: "Review session not found.",
      };
    }

    const config = configRow as {
      tenant_id: string;
      client_review_token: string;
      client_selected_template_slug: string | null;
      client_edit_session_started_at: string | null;
      client_approval_at: string | null;
      client_approval_locked: boolean;
    };

    // 2. Load tenant
    const { data: tenantRow, error: tenantErr } = await supabase
      .from("tenants")
      .select("id, slug, brand_config, status")
      .eq("id", config.tenant_id)
      .single();

    if (tenantErr || !tenantRow) {
      return { ok: false, reason: "not_found", message: "Tenant not found." };
    }

    const tenant = tenantRow as {
      id: string;
      slug: string;
      brand_config: Record<string, unknown>;
      status: string;
    };

    // 3. Find selected variant index.
    // Prefer the row explicitly marked status = 'selected' because variants
    // generated from a single chosen template all share the same template_slug.
    let selectedVariantIndex: number | null = null;
    const { data: selectedVariantRow } = await supabase
      .from("tenant_site_variants")
      .select("variant_index")
      .eq("tenant_id", tenant.id)
      .eq("status", "selected")
      .order("updated_at", { ascending: false })
      .order("variant_index", { ascending: true })
      .limit(1)
      .maybeSingle();

    if (
      selectedVariantRow &&
      typeof (selectedVariantRow as { variant_index?: unknown })
        .variant_index === "number"
    ) {
      selectedVariantIndex = (selectedVariantRow as { variant_index: number })
        .variant_index;
    } else if (config.client_selected_template_slug) {
      const { data: variantRow } = await supabase
        .from("tenant_site_variants")
        .select("variant_index")
        .eq("tenant_id", tenant.id)
        .eq("template_slug", config.client_selected_template_slug)
        .in("status", ["sent_to_review", "generated"])
        .order("variant_index", { ascending: true })
        .limit(1)
        .maybeSingle();

      if (
        variantRow &&
        typeof (variantRow as { variant_index?: unknown }).variant_index ===
          "number"
      ) {
        selectedVariantIndex = (variantRow as { variant_index: number })
          .variant_index;
      }
    }

    // 4. Compute permissions
    const isApprovalLocked = config.client_approval_locked === true;
    const approvalAt = config.client_approval_at;
    const withinGracePeriod = approvalAt
      ? Date.now() - new Date(approvalAt).getTime() < APPROVAL_GRACE_PERIOD_MS
      : false;

    const canEdit = !isApprovalLocked;

    const permissions: ClientEditPermissions = {
      canEditText: canEdit,
      canSwapImages: canEdit,
      canChangeColors: canEdit,
      canApprove: !approvalAt && !isApprovalLocked,
      canUnaprove: !!approvalAt && withinGracePeriod && !isApprovalLocked,
      isLocked: isApprovalLocked,
    };

    // 5. Mark edit session as started if first visit
    if (!config.client_edit_session_started_at) {
      await supabase
        .from("tenant_site_config")
        .update({ client_edit_session_started_at: new Date().toISOString() })
        .eq("tenant_id", tenant.id)
        .is("client_edit_session_started_at", null);
    }

    const brandConfig = tenant.brand_config ?? {};
    const businessName =
      typeof brandConfig.business_name === "string"
        ? brandConfig.business_name
        : "Your Business";

    return {
      ok: true,
      session: {
        tenantId: tenant.id,
        slug: tenant.slug,
        businessName,
        reviewToken: config.client_review_token,
        selectedVariantIndex,
        selectedTemplateSlug: config.client_selected_template_slug,
        brandConfig,
        permissions,
        editSessionStartedAt: config.client_edit_session_started_at,
        approvalAt,
        approvalLocked: isApprovalLocked,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: "error",
      message: err instanceof Error ? err.message : "Unexpected error",
    };
  }
}

// ---------------------------------------------------------------------------
// canClientEditVariant
// Quick permission check used inside server actions before mutating data.
// Returns { allowed: true } or { allowed: false, reason }
// ---------------------------------------------------------------------------

export async function canClientEditVariant(
  reviewToken: string,
): Promise<{ allowed: true } | { allowed: false; reason: string }> {
  const result = await resolveClientEditSession(reviewToken);
  if (!result.ok) return { allowed: false, reason: result.message };

  const { permissions } = result.session;
  if (permissions.isLocked) {
    return {
      allowed: false,
      reason:
        "Your design has been approved and is locked for deployment. Contact support to request changes.",
    };
  }
  if (!permissions.canEditText) {
    return { allowed: false, reason: "Editing is not available at this time." };
  }
  return { allowed: true };
}
