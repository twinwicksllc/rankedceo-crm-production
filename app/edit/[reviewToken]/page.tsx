// =============================================================================
// app/edit/[reviewToken]/page.tsx
// Client self-service editor — server entry point.
//
// Phase 6.1: Added portal home (Overview tab).
// Phase 8.2: Added Billing tab (?tab=billing) + checkout success redirect.
//
//   ?tab=overview  → PortalHome (default when tab is absent or 'overview')
//   ?tab=edit      → EditorShell (full editor)
//   ?tab=history   → EditorShell with history panel open
//   ?tab=layout    → LayoutTab (reorder, show/hide, add, duplicate, remove)
//   ?tab=billing   → BillingTab (plan, invoices, upgrade)
//
// Resolves the review token, loads the selected variant, builds the editable
// field list, and hands the data to the appropriate shell component.
// =============================================================================

import { notFound } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { loadLaunchState, type LaunchState } from "@/lib/waas/launch-state";
import { resolveClientEditSession } from "@/lib/waas/client-edit/edit-session";
import type { ClientEditSession } from "@/lib/waas/client-edit/edit-session";
import { buildEditableFields } from "@/lib/waas/client-edit/editable-fields";
import {
  applyTenantContextToSections,
  extractTenantSectionContext,
} from "@/lib/waas/templates/registry";
import {
  getTenantPortalData,
  getTenantAuditHistory,
  getTenantLeads,
} from "@/lib/waas/actions/client-edit";
import { getTenantBillingStatus } from "@/lib/waas/actions/billing";
import { resolvePortalTab } from "@/lib/waas/portal-state";
import { PortalShell } from "./portal-shell";
import type { SectionConfig } from "@/lib/waas/templates/types";

export const dynamic = "force-dynamic";
export const revalidate = 0;

interface PageProps {
  params: Promise<{ reviewToken: string }>;
  searchParams: Promise<{
    tab?: string | string[];
    checkout?: string | string[];
    approve?: string | string[];
  }>;
}
// ---------------------------------------------------------------------------
// Server-only helper: load sections_json for the currently-selected variant
// ---------------------------------------------------------------------------

async function loadSelectedVariantSections(
  tenantId: string,
  variantIndex: number | null,
): Promise<SectionConfig[]> {
  if (variantIndex == null) return [];

  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return [];

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: row } = await supabase
    .from("tenant_site_variants")
    .select("sections_json")
    .eq("tenant_id", tenantId)
    .eq("variant_index", variantIndex)
    .single();

  if (!row) return [];

  const sections = (row as { sections_json: unknown }).sections_json;
  return Array.isArray(sections) ? (sections as SectionConfig[]) : [];
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Fallback lookup for tenant columns (`primary_trade`, `target_location`) used
 * only if `resolveClientEditSession` did not already expose them on `session`.
 */
async function loadTenantEditContext(tenantId: string): Promise<{
  primaryTrade: string | null;
  targetLocation: string | null;
}> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return { primaryTrade: null, targetLocation: null };
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: row } = await supabase
    .from("tenants")
    .select("primary_trade, target_location")
    .eq("id", tenantId)
    .single();

  if (!row || typeof row !== "object") {
    return { primaryTrade: null, targetLocation: null };
  }

  const rec = row as Record<string, unknown>;
  return {
    primaryTrade: firstNonEmptyString(rec.primary_trade),
    targetLocation: firstNonEmptyString(rec.target_location),
  };
}

/**
 * Like loadSelectedVariantSections, but returns null when the sections could
 * not be read (missing env, failed query, no variant), so the Layout tab never
 * edits against an empty snapshot.
 */
// Funnel stage + hold for the Billing tab's launch card. Null on any problem.
async function loadBillingLaunchState(tenantId: string): Promise<LaunchState | null> {
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  return loadLaunchState(supabase, tenantId);
}

async function loadLayoutSections(
  tenantId: string,
  variantIndex: number | null,
): Promise<SectionConfig[] | null> {
  if (variantIndex == null) return [];
  const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  const key = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const supabase = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: row, error } = await supabase
    .from("tenant_site_variants")
    .select("sections_json")
    .eq("tenant_id", tenantId)
    .eq("variant_index", variantIndex)
    .single();
  if (error || !row) return null;
  const sections = (row as { sections_json: unknown }).sections_json;
  return Array.isArray(sections) && sections.length > 0
    ? (sections as SectionConfig[])
    : null;
}

// ---------------------------------------------------------------------------
// Shared session shape (used in all tab branches)
// ---------------------------------------------------------------------------

function buildSessionShape(session: ClientEditSession) {
  return {
    tenantId: session.tenantId,
    slug: session.slug,
    businessName: session.businessName,
    reviewToken: session.reviewToken,
    selectedVariantIndex: session.selectedVariantIndex,
    selectedTemplateSlug: session.selectedTemplateSlug,
    permissions: session.permissions,
    approvalAt: session.approvalAt,
    approvalLocked: session.approvalLocked,
  };
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default async function ClientEditorPage({
  params,
  searchParams,
}: PageProps) {
  const { reviewToken } = await params;
  const resolvedSearchParams = await searchParams;
  const rawTab =
    typeof resolvedSearchParams?.tab === "string"
      ? resolvedSearchParams.tab.trim().toLowerCase()
      : "";
  const requestedTab = rawTab || "overview";
  const checkoutSuccess = resolvedSearchParams?.checkout === "success";

  const result = await resolveClientEditSession(reviewToken);
  if (!result.ok) {
    console.error("[ClientEditorPage] resolveClientEditSession failed:", {
      reason: result.reason,
      message: result.message,
      tokenPrefix: reviewToken?.slice(0, 8),
      waasUrl: process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL?.slice(0, 40),
      hasServiceKey: !!process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY,
    });
    notFound();
  }

  const session = result.session;
  const sessionShape = buildSessionShape(session);
  // Before a site exists the editor tabs have nothing to show: send them to
  // the overview (pending-review state) instead of an empty editor.
  const tab = resolvePortalTab(requestedTab, session);

  // ------------------------------------------------------------------
  // Tab: billing — load billing status and render BillingTab
  // ------------------------------------------------------------------
  if (tab === "billing") {
    const [billingResult, launchState] = await Promise.all([
      getTenantBillingStatus(session.tenantId),
      loadBillingLaunchState(session.tenantId),
    ]);

    return (
      <PortalShell
        session={sessionShape}
        portalData={null}
        launchState={launchState}
        activeTab="billing"
        billingStatus={
          billingResult.success ? (billingResult.data ?? null) : null
        }
        checkoutSuccess={checkoutSuccess}
      />
    );
  }

  // ------------------------------------------------------------------
  // Tab: audits — load audit history
  // ------------------------------------------------------------------
  if (tab === "audits") {
    const auditsResult = await getTenantAuditHistory(reviewToken);

    return (
      <PortalShell
        session={sessionShape}
        portalData={null}
        activeTab="audits"
        auditHistory={auditsResult.success ? (auditsResult.data ?? []) : []}
      />
    );
  }

  // ------------------------------------------------------------------
  // Tab: leads — messages sent through the contact form on the tenant's site
  // ------------------------------------------------------------------
  if (tab === "leads") {
    const leadsResult = await getTenantLeads(reviewToken);

    // A failed load is shown as an error, not as "no messages yet".
    return (
      <PortalShell
        session={sessionShape}
        portalData={null}
        activeTab="leads"
        leads={leadsResult.success ? (leadsResult.data ?? []) : []}
        leadsError={
          leadsResult.success
            ? null
            : (leadsResult.error ?? "Your messages could not be loaded.")
        }
      />
    );
  }

  // ------------------------------------------------------------------
  // Tab: layout (B3) — the selected variant's sections, in stored order
  // ------------------------------------------------------------------
  if (tab === "layout") {
    const layoutSections = await loadLayoutSections(
      session.tenantId,
      session.selectedVariantIndex,
    );
    return (
      <PortalShell
        session={sessionShape}
        portalData={null}
        activeTab="layout"
        layoutSections={
          layoutSections?.map((s) => ({
            id: s.id,
            section: s.section,
            enabled: s.enabled !== false,
          })) ?? null
        }
      />
    );
  }

  // ------------------------------------------------------------------
  // Tab: overview (and any unknown tab fallback) — load portal data
  // (lightweight) and show portal home instead of leaking into the editor
  // ------------------------------------------------------------------
  if (tab === "overview" || (tab !== "edit" && tab !== "history")) {
    const portalResult = await getTenantPortalData(reviewToken);

    return (
      <PortalShell
        session={sessionShape}
        portalData={portalResult.success ? (portalResult.data ?? null) : null}
        activeTab="overview"
      />
    );
  }

  // ------------------------------------------------------------------
  // Tab: edit or history — load sections + billing and show the editor shell
  // ------------------------------------------------------------------
  const sessionRecord = session as unknown as Record<string, unknown>;
  const brandRecord =
    session.brandConfig && typeof session.brandConfig === "object"
      ? (session.brandConfig as unknown as Record<string, unknown>)
      : null;
  const sessionPrimaryTrade = firstNonEmptyString(
    sessionRecord.primaryTrade,
    sessionRecord.primary_trade,
    brandRecord?.primary_trade,
    brandRecord?.primaryTrade,
  );
  const explicitTargetLocation = firstNonEmptyString(
    sessionRecord.targetLocation,
    sessionRecord.target_location,
  );
  const sessionContext = extractTenantSectionContext(session);
  const needsTenantFallback = !sessionPrimaryTrade || !explicitTargetLocation;

  const [sections, billingResult, tenantFallback] = await Promise.all([
    loadSelectedVariantSections(session.tenantId, session.selectedVariantIndex),
    getTenantBillingStatus(session.tenantId),
    needsTenantFallback
      ? loadTenantEditContext(session.tenantId)
      : Promise.resolve(null),
  ]);

  const primaryTrade =
    sessionPrimaryTrade ?? tenantFallback?.primaryTrade ?? null;
  const targetLocation =
    explicitTargetLocation ??
    tenantFallback?.targetLocation ??
    sessionContext.targetLocation ??
    null;

  const gatedSections = applyTenantContextToSections(sections, {
    ...sessionContext,
    targetLocation,
  });

  const editableFields = buildEditableFields({
    sections: gatedSections,
    brandConfig: session.brandConfig,
    primaryTrade,
    operatingHours: sessionContext.operatingHours ?? null,
    serviceArea: sessionContext.serviceArea ?? null,
    targetLocation,
  });

  return (
    <PortalShell
      session={sessionShape}
      portalData={null}
      activeTab={tab === "history" ? "history" : "edit"}
      billingStatus={
        billingResult.success ? (billingResult.data ?? null) : null
      }
      editorProps={{ initialFields: editableFields }}
    />
  );
}
