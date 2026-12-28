"use server";

import type { AuditReportData } from "@/lib/waas/types";
import { getDisplayScore } from "@/lib/waas/services/audit-engine/scoring";
import { getRawClient } from "./_shared";
import {
  isSameBusinessAsAudit,
  resolveBusinessNameFromAudit,
  resolveLocationFromAudit,
} from "./audit-prefill-helpers";

// ---------------------------------------------------------------------------
// Audit Data Extraction Helper
// Fetches audit and pre-fills brand_config with keywords, competitors, etc.
// ---------------------------------------------------------------------------

/**
 * Step 1 pre-fill data derived from audit.
 * All fields are optional and flagged as "From your audit" suggestions.
 * Users always see these as editable pre-fills, never auto-submitted.
 */
export interface AuditPreFillData {
  business_name_guess?: string | null;
  services_list?: string[] | null;
  suggested_tagline?: string | null;
  city_guess?: string | null;
  state_guess?: string | null;
  email_guess?: string | null;
  /** The audited URL, used by Step 1 to verify business identity and avoid cross-contamination. */
  audited_target_url?: string | null;
}

export async function extractAuditDataForPreFill(
  auditId: string | null | undefined,
  targetBusinessName?: string | null,
): Promise<{
  audit_enhancements: Record<string, unknown> | null;
  audit_matched: boolean;
  audit_found: boolean;
}> {
  if (!auditId) {
    return { audit_enhancements: null, audit_matched: false, audit_found: false };
  }

  try {
    const supabase = getRawClient();
    const { data: audit } = await supabase
      .from("audits")
      .select("report_data, requestor_company, target_url, location_detected")
      .eq("id", auditId)
      .single();

    if (!audit) {
      return {
        audit_enhancements: null,
        audit_matched: false,
        audit_found: false,
      };
    }

    const row = audit as {
      report_data: unknown;
      requestor_company?: string | null;
      target_url?: string | null;
      location_detected?: string | null;
    };
    const report = row.report_data as AuditReportData | null;

    // Prefer exact resolved city/state over raw area/county strings
    const resolvedLoc = resolveLocationFromAudit({
      locationDetected: row.location_detected,
      report,
    });
    const resolvedLocationLabel =
      resolvedLoc.city && resolvedLoc.state
        ? `${resolvedLoc.city}, ${resolvedLoc.state}`
        : (row.location_detected ??
          report?.provider_meta?.keyword_detected_location ??
          null);

    // Cross-contamination guard: when the caller supplies the business name
    // being onboarded and it does not match the audited business, refuse to
    // carry over the audited business's keywords, competitors, or metadata
    // and instruct callers to detach `source_audit_id`.
    if (targetBusinessName !== undefined && targetBusinessName !== null) {
      const auditedName = resolveBusinessNameFromAudit({
        requestorCompany: row.requestor_company,
        targetUrl: row.target_url,
        report,
      });
      if (
        !isSameBusinessAsAudit(targetBusinessName, {
          auditedName,
          targetUrl: row.target_url,
          location: resolvedLocationLabel,
        })
      ) {
        return {
          audit_enhancements: null,
          audit_matched: false,
          audit_found: true,
        };
      }
    }

    if (!report) {
      return {
        audit_enhancements: null,
        audit_matched: true,
        audit_found: true,
      };
    }

    const enhancements: Record<string, unknown> = {};

    // Extract keywords from rankings
    if (
      report.rankings &&
      Array.isArray(report.rankings) &&
      report.rankings.length > 0
    ) {
      const keywords = report.rankings.slice(0, 5).map((r) => r.keyword);
      enhancements.keywords_from_audit = keywords;
    }

    if (resolvedLocationLabel) {
      enhancements.detected_location = resolvedLocationLabel;
    }

    if (report.provider_meta?.keyword_detected_industry) {
      enhancements.detected_industry =
        report.provider_meta.keyword_detected_industry;
    }

    // Extract competitors for "interesting sites" reference
    if (
      report.competitors &&
      Array.isArray(report.competitors) &&
      report.competitors.length > 0
    ) {
      const competitors_data = report.competitors.map((c) => ({
        url: c.url,
        domain_authority: c.domain_authority,
        keywords_ranking: c.keywords_ranking,
        top_keywords: c.top_keywords || [],
      }));
      enhancements.competitors_from_audit = competitors_data;
    }

    // Store page speed metrics for builder recommendations
    if (report.page_speed) {
      enhancements.page_speed_from_audit = report.page_speed;
    }

    // Store audit scores for reference (route overall through getDisplayScore
    // so stored and displayed scores stay consistent across surfaces).
    if (report.summary) {
      enhancements.audit_scores = {
        overall: getDisplayScore(report.summary).score,
        performance: report.summary.performance_score,
        seo: report.summary.seo_score,
        mobile: report.summary.mobile_score,
        accessibility: report.summary.accessibility_score,
      };
    }

    return {
      audit_enhancements:
        Object.keys(enhancements).length > 0 ? enhancements : null,
      audit_matched: true,
      audit_found: true,
    };
  } catch (err) {
    console.error("Error extracting audit data:", err);
    return {
      audit_enhancements: null,
      audit_matched: false,
      audit_found: false,
    };
  }
}

/**
 * Audit-to-onboarding pre-fill for Step 1.
 * Derives only exact identity/location fields that belong to the audited
 * business (never truncating the legal name, never filling a county as a city,
 * and never fabricating a tagline or scraping search keywords into services).
 * All values remain editable suggestions ("From your audit").
 */
export async function extractAuditPreFillForStep1(
  auditId: string | null | undefined,
): Promise<AuditPreFillData> {
  if (!auditId) return {};

  try {
    const supabase = getRawClient();
    const { data: audit } = await supabase
      .from("audits")
      .select(
        "report_data, requestor_email, requestor_company, target_url, location_detected",
      )
      .eq("id", auditId)
      .single();

    if (!audit) return {};

    const row = audit as {
      report_data: unknown;
      requestor_email?: string | null;
      requestor_company?: string | null;
      target_url?: string | null;
      location_detected?: string | null;
    };
    const report = row.report_data as AuditReportData | null;
    if (!report) return {};

    const preFill: AuditPreFillData = {
      audited_target_url: row.target_url ?? null,
      // Never pre-fill fabricated SEO remediation taglines or raw audit
      // search keywords into the onboarding business's tagline/services fields.
      suggested_tagline: null,
      services_list: null,
    };

    if (row.requestor_email) {
      preFill.email_guess = row.requestor_email;
    }

    preFill.business_name_guess = resolveBusinessNameFromAudit({
      requestorCompany: row.requestor_company,
      targetUrl: row.target_url,
      report,
    });

    const { city, state } = resolveLocationFromAudit({
      locationDetected: row.location_detected,
      report,
    });
    preFill.city_guess = city;
    preFill.state_guess = state;

    return preFill;
  } catch (err) {
    console.error("Error extracting Step 1 pre-fill data:", err);
    return {};
  }
}
