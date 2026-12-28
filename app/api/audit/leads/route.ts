// =============================================================================
// POST /api/audit/leads
// Captures lead email from the audit report page before PDF download.
// Public endpoint — saves to leads table via capture_audit_lead() RPC.
// ALSO: Updates tenant's brand_config with captured contact info.
// Reads/writes use the service-role client (the anon role has no SELECT/UPDATE
// on audits/tenants).
// =============================================================================

import type { SupabaseClient } from "@supabase/supabase-js";
import { NextRequest, NextResponse } from "next/server";
import {
  updateAuditRecord,
  captureAuditLead,
  getWaasAdminClient,
} from "@/lib/waas/supabase";
import { createClient } from "@/lib/supabase/server";
import { canUpdateTenantBrandConfig } from "@/lib/waas/capture-audit-lead";
import { SendGridService } from "@/lib/services/sendgrid-service";
import { escapeHtml } from "@/lib/utils";
import { signAuditToken } from "@/lib/waas/audit-share-token";
import type { WaasAudit, WaasTenant } from "@/lib/waas/types";

// ---------------------------------------------------------------------------
// Phone normalization helper
// Strips formatting, validates digit count, returns a clean E.164-style string
// or the standard US format (555) 123-4567 for storage.
//
// Accepts:
//   '5551234567'       → '(555) 123-4567'
//   '555-123-4567'     → '(555) 123-4567'
//   '(555) 123-4567'   → '(555) 123-4567'
//   '+15551234567'     → '+1 (555) 123-4567'
//   '+442071234567'    → '+44 207 123 4567'  (kept as-is, just trimmed)
// Returns null if the number has fewer than 10 digits.
// ---------------------------------------------------------------------------
function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // International numbers (start with +): keep as-is after basic cleanup
  if (trimmed.startsWith("+")) {
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length < 7 || digits.length > 15) return null;
    return trimmed; // preserve original international format
  }

  // Strip all non-digit characters
  const digits = trimmed.replace(/\D/g, "");

  // US number with country code prefix (1XXXXXXXXXX)
  const usDigits =
    digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;

  if (usDigits.length !== 10) return null;

  // Format as (555) 123-4567
  return `(${usDigits.slice(0, 3)}) ${usDigits.slice(3, 6)}-${usDigits.slice(6)}`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      email,
      audit_id,
      name,
      phone,
      company,
      target_url,
      industry,
      location,
      utm_source,
      utm_medium,
      utm_campaign,
      referrer_url,
      optimization_requested,
      // `token` may be forwarded by clients for lead attribution, but share
      // tokens intentionally do NOT authorize tenant brand_config overwrites.
    } = body;

    // Validate required fields
    if (!email?.trim()) {
      return NextResponse.json({ error: "email is required" }, { status: 400 });
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      return NextResponse.json(
        { error: "Invalid email address" },
        { status: 400 },
      );
    }

    if (!audit_id) {
      return NextResponse.json(
        { error: "audit_id is required" },
        { status: 400 },
      );
    }

    if (!phone?.trim()) {
      return NextResponse.json({ error: "phone is required" }, { status: 400 });
    }

    // Normalize and validate phone number before storing
    const normalizedPhone = normalizePhone(String(phone).trim());
    if (!normalizedPhone) {
      return NextResponse.json(
        { error: "Please enter a valid phone number (at least 10 digits)" },
        { status: 400 },
      );
    }

    if (!company?.trim()) {
      return NextResponse.json(
        { error: "company is required" },
        { status: 400 },
      );
    }

    // Snapshot audit ownership metadata BEFORE captureAuditLead runs, because
    // capture_audit_lead backfills audits.requestor_email via COALESCE when it
    // was previously NULL. Reading it first prevents a signed-in non-owner from
    // claiming an unowned audit's requestor_email in the same request and then
    // passing the session-ownership check for tenant brand_config updates.
    let preCaptureAudit: Pick<
      WaasAudit,
      "tenant_id" | "id" | "requestor_email"
    > | null = null;
    try {
      const { data } = (await getWaasAdminClient()
        .from("audits")
        .select("tenant_id, id, requestor_email")
        .eq("id", String(audit_id))
        .single()) as {
        data: Pick<WaasAudit, "tenant_id" | "id" | "requestor_email"> | null;
        error: unknown;
      };
      preCaptureAudit = data;
    } catch (lookupErr) {
      console.warn(
        "[/api/audit/leads] Non-fatal pre-capture audit lookup failed:",
        lookupErr,
      );
    }

    // Call the Supabase RPC via typed helper (avoids Supabase 2.x ExactMatch issues)
    const { leadId, error } = await captureAuditLead({
      email: String(email).trim().toLowerCase(),
      audit_id: String(audit_id),
      name: name != null ? String(name) : null,
      phone: normalizedPhone,
      company: company != null ? String(company) : null,
      target_url: target_url != null ? String(target_url) : null,
      industry: industry != null ? String(industry) : null,
      location: location != null ? String(location) : null,
      utm_source: utm_source != null ? String(utm_source) : null,
      utm_medium: utm_medium != null ? String(utm_medium) : null,
      utm_campaign: utm_campaign != null ? String(utm_campaign) : null,
      referrer_url: referrer_url != null ? String(referrer_url) : null,
      optimization_requested: Boolean(optimization_requested),
    });

    if (error) {
      console.error("[/api/audit/leads] Capture lead error:", error);
      return NextResponse.json(
        { error: "Failed to save your information" },
        { status: 500 },
      );
    }

    // Link lead_id back to audit (non-fatal: lead row is already persisted)
    if (leadId) {
      try {
        const linked = await updateAuditRecord(String(audit_id), {
          lead_id: leadId,
        });
        if (!linked) {
          console.warn("[/api/audit/leads] Failed to link lead_id to audit:", {
            audit_id: String(audit_id),
            leadId,
          });
        }
      } catch (linkErr) {
        console.error(
          "[/api/audit/leads] Exception linking lead_id to audit:",
          linkErr,
        );
      }
    }

    // ──────────────────────────────────────────────────────────────────────
    // SEND NOTIFICATION TO ADMIN IF OPTIMIZATION REQUESTED
    // ──────────────────────────────────────────────────────────────────────
    if (optimization_requested) {
      try {
        const sendgridKey = process.env.SENDGRID_API_KEY;
        const fromEmail =
          process.env.SENDGRID_FROM_EMAIL ?? "notifications@rankedceo.com";
        const adminEmail =
          process.env.WAAS_ADMIN_EMAIL ?? "darrick@rankedceo.com";

        if (sendgridKey) {
          const sg = new SendGridService(sendgridKey);
          // Share token (decision D1=A): the admin email links are capability
          // URLs so they open even if the admin is not signed in.
          const shareToken = signAuditToken(String(audit_id));
          const tokenQuery = shareToken
            ? `?token=${encodeURIComponent(shareToken)}`
            : "";
          const reportUrl = `${req.nextUrl.origin}/audit/${audit_id}${tokenQuery}`;
          const pdfUrl = `${req.nextUrl.origin}/api/audit/${audit_id}/pdf${tokenQuery}`;

          await sg.sendEmail({
            to: adminEmail,
            from: fromEmail,
            fromName: "RankedCEO Audit Tool",
            subject: `🚀 Optimization Request: ${String(company || name || email).replace(/[\r\n]+/g, " ")}`,
            html: `
              <div style="font-family: sans-serif; line-height: 1.6; color: #1a1a1a; max-width: 600px; margin: 0 auto; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
                <div style="background: #0f172a; padding: 24px; text-align: center;">
                  <h1 style="color: #ffffff; margin: 0; font-size: 20px;">Optimization Request Captured</h1>
                </div>
                <div style="padding: 32px;">
                  <p style="font-size: 16px; margin-bottom: 24px;">A new prospect has requested <strong>site optimization</strong> for their existing property instead of a migration.</p>
                  
                  <div style="background: #f8fafc; padding: 20px; border-radius: 8px; margin-bottom: 24px;">
                    <h3 style="margin-top: 0; font-size: 14px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em;">Prospect Details</h3>
                    <table style="width: 100%; border-collapse: collapse;">
                      <tr>
                        <td style="padding: 4px 0; color: #64748b; font-size: 14px; width: 100px;">Name:</td>
                        <td style="padding: 4px 0; font-size: 14px; font-weight: 600;">${escapeHtml(name) || "—"}</td>
                      </tr>
                      <tr>
                        <td style="padding: 4px 0; color: #64748b; font-size: 14px;">Company:</td>
                        <td style="padding: 4px 0; font-size: 14px; font-weight: 600;">${escapeHtml(company) || "—"}</td>
                      </tr>
                      <tr>
                        <td style="padding: 4px 0; color: #64748b; font-size: 14px;">Email:</td>
                        <td style="padding: 4px 0; font-size: 14px; font-weight: 600;">${escapeHtml(email)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 4px 0; color: #64748b; font-size: 14px;">Phone:</td>
                        <td style="padding: 4px 0; font-size: 14px; font-weight: 600;">${escapeHtml(normalizedPhone)}</td>
                      </tr>
                      <tr>
                        <td style="padding: 4px 0; color: #64748b; font-size: 14px;">Target URL:</td>
                        <td style="padding: 4px 0; font-size: 14px; font-weight: 600;">${escapeHtml(target_url) || "—"}</td>
                      </tr>
                    </table>
                  </div>

                  <div style="text-align: center; gap: 12px;">
                    <a href="${reportUrl}" style="display: inline-block; padding: 12px 24px; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">View Live Report</a>
                    <a href="${pdfUrl}" style="display: inline-block; padding: 12px 24px; background: #ffffff; color: #2563eb; text-decoration: none; border-radius: 6px; border: 1px solid #2563eb; font-weight: 600; font-size: 14px; margin-left: 10px;">Download PDF</a>
                  </div>
                </div>
                <div style="background: #f1f5f9; padding: 16px; text-align: center; color: #94a3b8; font-size: 12px;">
                  RankedCEO CRM · Automated Audit Notification
                </div>
              </div>
            `,
          });
        }
      } catch (emailErr) {
        console.error("[/api/audit/leads] Admin notification error:", emailErr);
      }
    }

    // ──────────────────────────────────────────────────────────────────────
    // UPDATE TENANT'S BRAND_CONFIG WITH CAPTURED CONTACT INFO
    // ──────────────────────────────────────────────────────────────────────
    try {
      // Service-role client: the anon role no longer has SELECT/UPDATE on
      // audits/tenants (the audits_anon_read_own policy is dropped). This route
      // stays publicly callable — it is the public lead-capture endpoint.
      const waasClient = getWaasAdminClient();

      // Resolve the authenticated session user (if any). Overwriting a linked
      // tenant's brand_config.contact is only permitted for an authenticated
      // session that owns the audit/tenant — NEVER on share-token-only auth or
      // unauthenticated form-body email matching.
      const authClient = await createClient();
      const {
        data: { user },
      } = await authClient.auth.getUser();

      let tenantId = preCaptureAudit?.tenant_id;

      // If no tenant_id on audit, try to find by source_audit_id
      if (!tenantId) {
        const { data: tenantByAudit } = (await waasClient
          .from("tenants")
          .select("id")
          .eq("source_audit_id", String(audit_id))
          .single()) as { data: Pick<WaasTenant, "id"> | null; error: unknown };
        tenantId = tenantByAudit?.id;
      }

      if (tenantId) {
        const { data: tenant } = user?.email
          ? ((await waasClient
              .from("tenants")
              .select("brand_config, submitted_by_email")
              .eq("id", tenantId)
              .single()) as {
              data: Pick<
                WaasTenant,
                "brand_config" | "submitted_by_email"
              > | null;
              error: unknown;
            })
          : { data: null };

        const callerOwnsAudit = canUpdateTenantBrandConfig({
          sessionUserEmail: user?.email,
          auditRequestorEmail: preCaptureAudit?.requestor_email,
          tenantSubmittedByEmail: tenant?.submitted_by_email,
        });

        // Update tenant's brand_config ONLY when the caller is the audit/tenant
        // owner via an authenticated session.
        if (callerOwnsAudit) {
          const currentBrandConfig =
            (tenant as { brand_config: Record<string, unknown> } | null)
              ?.brand_config ?? {};
          const currentContact =
            (currentBrandConfig.contact as Record<string, unknown> | null) ??
            {};

          const updatedBrandConfig = {
            ...currentBrandConfig,
            contact: {
              ...currentContact,
              name: name || currentContact.name,
              email: email,
              phone: normalizedPhone || currentContact.phone,
              company: company || currentContact.company,
            },
            pdf_download_at: new Date().toISOString(),
            pdf_downloads:
              ((currentBrandConfig.pdf_downloads as number) ?? 0) + 1,
          };

          // The typed WaasDatabase client rejects this update payload at compile
          // time; use the same client instance viewed as untyped (no runtime change).
          await (waasClient as unknown as SupabaseClient)
            .from("tenants")
            .update({
              brand_config: updatedBrandConfig,
              updated_at: new Date().toISOString(),
            })
            .eq("id", tenantId);

          console.log(
            "[/api/audit/leads] Updated tenant",
            tenantId,
            "with contact info from PDF download",
          );
        } else {
          console.warn(
            "[/api/audit/leads] skipping tenant brand_config update: caller is not an authenticated audit owner",
          );
        }
      }
    } catch (tenantErr) {
      // Log but don't fail the response
      console.error(
        "[/api/audit/leads] Failed to update tenant brand_config:",
        tenantErr,
      );
    }

    return NextResponse.json(
      {
        success: true,
        lead_id: leadId,
        message: "Report will be sent to your email shortly.",
      },
      { status: 201 },
    );
  } catch (err) {
    console.error("[/api/audit/leads] Exception:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
