// =============================================================================
// POST /api/audit/[auditId]/create-tenant
// Create a tenant from a completed audit (prospect → customer conversion)
// Idempotent: returns existing tenant if already created from this audit
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { authUserExistsByEmail } from "@/lib/supabase/auth-user-lookup";
import { getWaasAdminClient, createTenantRecord, updateTenantRecord } from "@/lib/waas/supabase";
import { ensureClientReviewToken } from "@/lib/waas/actions/admin/_review-token";
import { signAuditToken } from "@/lib/waas/audit-share-token";
import { createClient } from "@/lib/supabase/server";
import { authorizeAuditAccess } from "@/lib/waas/audit-access-server";
import type { AuditAccessRecord } from "@/lib/waas/audit-access";
import { sendTenantNotification, sendAuditReportReadyEmail } from "@/lib/waas/services/notifications";
import type { WaasTenantInsert, WaasTenantUpdate } from "@/lib/waas/supabase";
import type { AuditOpportunity, WaasTenant } from "@/lib/waas/types";
import { rankOpportunities } from "@/lib/waas/services/audit-engine/findings";

interface CreateTenantResponse {
  tenantId: string;
  reviewToken: string;
  existing?: boolean; // true if tenant already existed for this audit
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ auditId: string }> },
): Promise<NextResponse<CreateTenantResponse | { error: string }>> {
  try {
    const { auditId } = await context.params;

    if (!auditId || typeof auditId !== "string") {
      return NextResponse.json(
        { error: "Invalid auditId" },
        { status: 400 },
      );
    }

    // Service-role client: the anon role no longer has SELECT on audits (the
    // audits_anon_read_own policy is dropped), so this read must bypass RLS.
    const adminClient = getWaasAdminClient();

    // ── Fetch audit record ──────────────────────────────────────────────────
    const { data: audit, error: auditError } = await adminClient
      .from("audits")
      .select("*")
      .eq("id", auditId)
      .single();

    if (auditError || !audit) {
      return NextResponse.json(
        { error: "Audit not found" },
        { status: 404 },
      );
    }

    // Authorization: creating a tenant from an audit — or handing back the
    // existing tenant's review token — must be limited to someone allowed to
    // read the audit (valid share token, matching signed-in email, tenant
    // owner, or admin). Otherwise anyone with an audit id could convert it or
    // fetch its review token.
    const token = req.nextUrl.searchParams.get("token");
    const authClient = await createClient();
    const {
      data: { user },
    } = await authClient.auth.getUser();
    const { allowed } = await authorizeAuditAccess({
      auditId,
      token,
      user,
      authClient,
      audit: audit as unknown as AuditAccessRecord,
    });
    if (!allowed) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const auditRow = audit as Record<string, unknown>;
    const requestorEmail = (auditRow.requestor_email as string | null) ?? null;
    const requestorName = (auditRow.requestor_name as string | null) ?? null;
    const location = (auditRow.location_detected as string | null) ?? null;

    if (!requestorEmail) {
      return NextResponse.json(
        { error: "Audit has no requestor email; cannot create tenant" },
        { status: 400 },
      );
    }

    // ── Check if tenant already exists for this audit ─────────────────────
    const { data: existingTenant } = await adminClient
      .from("tenants")
      .select("id")
      .eq("source_audit_id", auditId)
      .maybeSingle();

    if (existingTenant) {
      // Tenant already created from this audit — get its review token
      const existingId = (existingTenant as { id: string }).id;
      const { data: configRow } = await adminClient
        .from("tenant_site_config")
        .select("client_review_token")
        .eq("tenant_id", existingId)
        .maybeSingle();

      const reviewToken = (configRow as { client_review_token?: string } | null)
        ?.client_review_token ?? null;

      if (!reviewToken) {
        const tokenResult = await ensureClientReviewToken(existingId);
        if (!tokenResult.success || !tokenResult.data) {
          return NextResponse.json(
            { error: "Failed to generate review token" },
            { status: 500 },
          );
        }
        return NextResponse.json({
          tenantId: existingId,
          reviewToken: tokenResult.data,
          existing: true,
        });
      }

      return NextResponse.json({
        tenantId: existingId,
        reviewToken,
        existing: true,
      });
    }

    // ── Check if auth user exists for requestor email ────────────────────
    // listUsers() needs the service-role key; the anon/SSR client silently
    // returns an empty list. `null` = lookup failed (unknown).
    let userExists: boolean | null = null;
    try {
      userExists = await authUserExistsByEmail(createAdminClient(), requestorEmail);
    } catch (err) {
      // Thrown errors (for example a missing service-role key).
      console.error("[create-tenant] auth user lookup threw:", err);
    }
    if (userExists === null) {
      // The helper reports API failures as `null` instead of throwing, so
      // log here too; otherwise the welcome email is skipped with no trace.
      // No email in the log line (PII).
      console.error(
        "[create-tenant] auth user lookup inconclusive; skipping account_created email",
      );
    }

    // ── Create new tenant ───────────────────────────────────────────────
    const slug = `prospect-${auditId.slice(0, 8)}`;
    const insert: WaasTenantInsert = {
      slug,
      status: "onboarding",
      target_location: location ?? null,
      brand_config: {
        business_name: requestorName ?? "New Business",
      },
    };

    let newTenant: WaasTenant | null = null;
    try {
      newTenant = await createTenantRecord(insert);
    } catch (createError) {
      console.error("[create-tenant] Failed to create tenant:", createError);
      return NextResponse.json(
        { error: "Failed to create tenant" },
        { status: 500 },
      );
    }

    if (!newTenant) {
      return NextResponse.json(
        { error: "Failed to create tenant" },
        { status: 500 },
      );
    }

    const tenantId = newTenant.id;

    // ── Update tenant with audit-specific fields ────────────────────────
    // Note: legal_name, source_audit_id, submitted_by_email, onboarding_step
    // exist in the database but aren't in the WaasTenantUpdate type, so we cast
    const update = {
      legal_name: requestorName ?? null,
      source_audit_id: auditId,
      submitted_by_email: requestorEmail,
      onboarding_step: 1,
    } as WaasTenantUpdate;

    try {
      await updateTenantRecord(tenantId, update);
    } catch (updateError) {
      console.error("[create-tenant] Failed to update tenant:", updateError);
      // Non-blocking: continue even if update fails
    }

    // ── Backfill audits.tenant_id for query-ability ─────────────────────
    // The original prospect audit is now linked to the new tenant via
    // tenants.source_audit_id. Backfill the reverse link so tenant-scoped
    // audit queries (e.g., getTenantAuditHistory) can find it.
    try {
      // Typed client rejects this payload at compile time; same instance, viewed as untyped.
      await (adminClient as unknown as SupabaseClient)
        .from("audits")
        .update({ tenant_id: tenantId })
        .eq("id", auditId);
    } catch (backfillError) {
      console.error("[create-tenant] Failed to backfill audits.tenant_id:", backfillError);
      // Non-blocking: continue even if backfill fails
    }

    // ── Generate review token ───────────────────────────────────────────
    const tokenResult = await ensureClientReviewToken(tenantId);
    if (!tokenResult.success || !tokenResult.data) {
      console.error("[create-tenant] Failed to generate review token");
      return NextResponse.json(
        { error: "Failed to generate review token" },
        { status: 500 },
      );
    }
    const reviewToken = tokenResult.data;

    // ── Send notifications (fire-and-forget) ────────────────────────────

    // 1. Send regular "audit_report_ready" email
    const reportPath = `/audit/${auditId}`;
    const baseUrl =
      process.env.NEXT_PUBLIC_APP_URL_PROD ??
      process.env.NEXT_PUBLIC_APP_URL ??
      "https://crm.rankedceo.com";
    // Share token (decision D1=A): the emailed report/PDF links are capability
    // URLs, so the recipient can open them without signing in.
    const shareToken = signAuditToken(auditId);
    const tokenQuery = shareToken
      ? `?token=${encodeURIComponent(shareToken)}`
      : "";
    const fullReportUrl = `${baseUrl}${reportPath}${tokenQuery}`;
    const fullPdfUrl = `${baseUrl}/api/audit/${auditId}/pdf${tokenQuery}`;

    const reportData = (auditRow.report_data as Record<string, unknown>) ?? {};
    const summary = (reportData.summary as Record<string, unknown>) ?? {};
    const score = summary.overall_score as number | undefined
      ? Math.round((summary.overall_score as number) * 100) / 100
      : 0;
    const grade = (reportData.grade as string) ?? "F";
    // Top 3 by impact then effort (same order as the report), not stored order.
    const opportunities = rankOpportunities(
      (reportData.opportunities as AuditOpportunity[] | undefined) ?? [],
    )
      .slice(0, 3)
      .map((o) => o.description ?? "");
    const nationalCompetitorNote =
      ((reportData.gap_analysis as { nationalCompetitorNote?: string } | undefined)
        ?.nationalCompetitorNote) ?? null;

    sendAuditReportReadyEmail({
      recipientEmail: requestorEmail,
      recipientName: requestorName,
      auditId,
      targetDomain: (auditRow.target_url as string) ?? "your site",
      score,
      grade,
      opportunities,
      auditUrl: fullReportUrl,
      pdfUrl: fullPdfUrl,
      nationalCompetitorNote,
    }).catch((err) =>
      console.error("[create-tenant] audit_report_ready email failed:", err),
    );

    // 2. Send "onboarding_started" notification email
    sendTenantNotification({
      type: "onboarding_started",
      tenantId,
      data: {
        businessName: requestorName ?? undefined,
        reviewUrl: `${baseUrl}/onboarding/1?tenantId=${tenantId}`,
      },
      recipientEmail: requestorEmail,
      dedupKey: `onboarding_started:${tenantId}`,
      dedupWindowHours: 24,
    }).catch((err) =>
      console.error("[create-tenant] onboarding_started email failed:", err),
    );

    // If auth user doesn't exist, send them an invite/welcome email
    // Only when we KNOW the user is absent; on lookup failure (null) skip it.
    if (userExists === false) {
      sendTenantNotification({
        type: "account_created",
        tenantId,
        data: {
          businessName: requestorName ?? undefined,
          reviewUrl: `${baseUrl}/audit/auth/confirm?next=/onboarding/1?tenantId=${tenantId}`,
        },
        recipientEmail: requestorEmail,
        dedupKey: `account_created:${tenantId}`,
        dedupWindowHours: 24,
      }).catch((err) =>
        console.error("[create-tenant] account_created email failed:", err),
      );
    }

    return NextResponse.json({
      tenantId,
      reviewToken,
    });
  } catch (err) {
    console.error("[create-tenant] Unexpected error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
