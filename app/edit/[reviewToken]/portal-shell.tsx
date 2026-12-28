"use client";

// =============================================================================
// app/edit/[reviewToken]/portal-shell.tsx
//
// Outer wrapper for the client portal — renders the top tab nav
// (Overview / Edit / History / Billing) and switches between tab views.
//
// Tab state is URL-driven (?tab=overview | edit | layout | history | audits | leads | billing).
// Navigating tabs does a shallow router.push so Next.js re-fetches
// the correct server content.
//
// Phase 6.1 — initial
// Phase 8.2 — added Billing tab
// =============================================================================

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import type { ClientEditPermissions } from "@/lib/waas/client-edit/edit-session";
import type { TenantPortalData } from "@/lib/waas/actions/client-edit";
import type { EditableField } from "@/lib/waas/client-edit/editable-fields";
import type { WaasFunnelStage, WaasPackageTier } from "@/lib/waas/types";
import type { TenantBillingStatus } from "@/lib/waas/actions/billing";
import { WAAS_PLAN_DISPLAY } from "@/lib/waas/billing-config";
import type { TenantAuditHistoryItem } from "@/lib/waas/actions/client-edit";
import { PortalHome, PendingReviewCard } from "./portal-home";
import { isStarterBuildReady } from "./status-strip";
import { buildClientPreviewUrl } from "@/lib/waas/templates/preview-url";
import { isAwaitingBuild, isEditorTab } from "@/lib/waas/portal-state";
import { EditorShell } from "./editor-shell";
import { BillingTab } from "./billing-tab";
import { AuditHistoryTab } from "./audit-history-tab";
import { LeadsTab } from "./leads-tab";
import { LayoutTab, type LayoutTabSection } from "./layout-tab";
import type { TenantLeadItem } from "@/lib/waas/client-edit/tenant-leads";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PortalSession {
  tenantId: string;
  slug: string;
  businessName: string;
  reviewToken: string;
  selectedVariantIndex: number | null;
  selectedTemplateSlug: string | null;
  permissions: ClientEditPermissions;
  approvalAt: string | null;
  approvalLocked: boolean;
}

interface PortalShellProps {
  session: PortalSession;
  portalData: TenantPortalData | null;
  activeTab:
    | "overview"
    | "edit"
    | "layout"
    | "history"
    | "billing"
    | "audits"
    | "leads";
  layoutSections?: LayoutTabSection[] | null;
  billingStatus?: TenantBillingStatus | null;
  /** F4: funnel stage + hold for routes without full portal data (the Billing tab). */
  launchState?: { funnelStage: WaasFunnelStage | null; held: boolean } | null;
  checkoutSuccess?: boolean;
  auditHistory?: TenantAuditHistoryItem[];
  leads?: TenantLeadItem[];
  leadsError?: string | null;
  editorProps?: {
    initialFields: EditableField[];
  };
}

// ---------------------------------------------------------------------------
// Tab config
// ---------------------------------------------------------------------------

const TABS = [
  { id: "overview", label: "Overview" },
  { id: "edit", label: "Edit" },
  { id: "layout", label: "Layout" },
  { id: "history", label: "History" },
  { id: "audits", label: "Audit" },
  { id: "leads", label: "Leads" },
  { id: "billing", label: "Billing" },
] as const;

type TabId = (typeof TABS)[number]["id"];

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function PortalShell({
  session,
  portalData,
  activeTab,
  billingStatus,
  launchState,
  checkoutSuccess,
  auditHistory,
  leads,
  leadsError,
  layoutSections,
  editorProps,
}: PortalShellProps) {
  const router = useRouter();
  const buildReady = isStarterBuildReady(portalData?.siteStatus);
  // Keep editor tabs (Edit/Layout/History) tied to a selectable variant so the
  // shell never exposes tabs that page.tsx's `resolvePortalTab` still redirects
  // to Overview; gate Preview separately on build readiness.
  const editorAwaitingVariant = isAwaitingBuild(session);
  const canEdit = !editorAwaitingVariant;
  const awaitingBuild = editorAwaitingVariant && !buildReady;
  const canPreview = !awaitingBuild;
  const visibleTabs = editorAwaitingVariant
    ? TABS.filter((t) => !isEditorTab(t.id))
    : TABS;
  const previewUrl = buildClientPreviewUrl(session.reviewToken);

  // Track whether the history panel is open in editor mode
  const [historyOpenOnMount, setHistoryOpenOnMount] = useState(
    activeTab === "history",
  );

  // When server renders tab=history, open the history panel inside EditorShell
  // (adjusted during render; the flag only ever flips to true).
  if (activeTab === "history" && !historyOpenOnMount) {
    setHistoryOpenOnMount(true);
  }

  const navigateTab = useCallback(
    (tab: TabId) => {
      router.push(`/edit/${session.reviewToken}?tab=${tab}`);
    },
    [router, session.reviewToken],
  );

  const resolvedBillingStatus: TenantBillingStatus | null =
    billingStatus ??
    (portalData?.billingStatus
      ? {
          packageTier: portalData.billingStatus.packageTier as WaasPackageTier,
          planInterval: portalData.billingStatus.planInterval,
          stripeCustomerId: null,
          stripeSubscriptionId: null,
          hasActiveSubscription:
            portalData.billingStatus.hasActiveSubscription,
          launchPayment: null,
          planDisplay:
            WAAS_PLAN_DISPLAY[
              portalData.billingStatus.packageTier as WaasPackageTier
            ],
        }
      : null);

  return (
    <div
      className="flex h-dvh flex-col bg-white"
      data-testid="client-portal-root"
    >
      {/* ------------------------------------------------------------------ */}
      {/* Top bar: business name + tab nav                                     */}
      {/* ------------------------------------------------------------------ */}
      <header className="shrink-0 border-b border-slate-200 bg-white">
        {/* Business name row + Logout */}
        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <span className="text-sm font-semibold text-slate-800 truncate">
              {session.businessName}
            </span>
            {session.approvalLocked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Live
              </span>
            )}
            {session.approvalAt && !session.approvalLocked && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10px] font-medium text-violet-700">
                <span className="h-1.5 w-1.5 rounded-full bg-violet-500 animate-pulse" />
                Deploying
              </span>
            )}
            {/* Build-in-progress badge — shown only before starter build completes */}
            {!session.approvalLocked &&
              !session.approvalAt &&
              portalData?.siteStatus &&
              !buildReady && (
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-medium text-sky-700">
                  <svg
                    className="h-2.5 w-2.5 text-sky-500 animate-spin"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v8H4z"
                    />
                  </svg>
                  Building
                </span>
              )}
            {/* AI Enhancing badge — Tier 1 done, Tier 2 in progress */}
            {!session.approvalLocked &&
              !session.approvalAt &&
              buildReady &&
              portalData?.siteStatus?.aiEnhancementStatus === "in_progress" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 border border-violet-200 px-2 py-0.5 text-[10px] font-medium text-violet-600">
                  <span className="h-1.5 w-1.5 rounded-full bg-violet-400 animate-pulse" />
                  AI Enhancing
                </span>
              )}
            {/* AI Enhanced badge — Tier 2 completed (Initiative 7: give the
                client a visible completion signal instead of leaving them to
                stumble onto the improved variant on their own). An email is
                also sent once, see lib/waas/services/generate-initial-site. */}
            {!session.approvalLocked &&
              !session.approvalAt &&
              portalData?.siteStatus?.aiEnhancementStatus === "completed" && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-medium text-emerald-700">
                  <svg
                    className="h-2.5 w-2.5"
                    xmlns="http://www.w3.org/2000/svg"
                    fill="none"
                    viewBox="0 0 14 14"
                  >
                    <path
                      d="M2 7l3.5 3.5L12 3"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  AI Enhanced
                </span>
              )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {canPreview && (
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="portal-header-preview-link"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap"
              >
                Preview Site ↗
              </a>
            )}
            {/* Logout: the route only accepts POST, so this is a form submit
                (same pattern as the dashboard and audit logout buttons). */}
            <form action="/api/auth/logout" method="post">
              <button
                type="submit"
                data-testid="logout"
                className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 rounded transition-colors whitespace-nowrap"
                title="Exit the portal"
              >
                Exit
              </button>
            </form>
          </div>
        </div>

        {/* Tab nav row */}
        <nav className="flex px-4" aria-label="Portal tabs">
          {visibleTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => navigateTab(tab.id)}
              aria-current={activeTab === tab.id ? "page" : undefined}
              aria-label={`${tab.label} tab`}
              data-testid={`portal-tab-${tab.id}`}
              data-tab={tab.id}
              className={`
                mr-1 flex items-center gap-1.5 border-b-2 px-3 pb-2 pt-1.5 text-xs font-medium transition-colors
                ${
                  activeTab === tab.id
                    ? "border-slate-900 text-slate-900"
                    : "border-transparent text-slate-400 hover:border-slate-300 hover:text-slate-600"
                }
              `}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      {/* ------------------------------------------------------------------ */}
      {/* Tab content */}
      <div className="flex min-h-0 flex-1">
        {/* Overview tab */}
        {activeTab === "overview" && portalData && (
          <div
            data-testid="overview-tab-content"
            className="flex flex-1 min-h-0"
          >
            <PortalHome
              businessName={session.businessName}
              tenantId={session.tenantId}
              reviewToken={session.reviewToken}
              data={portalData}
              awaitingBuild={awaitingBuild}
              canEdit={canEdit}
              onGoToEdit={() => navigateTab("edit")}
              onGoToHistory={() => navigateTab("history")}
            />
          </div>
        )}

        {/* Pre-build: the pending card needs only the session, so a failed
            portal-data fetch must not replace it with an error. */}
        {activeTab === "overview" && !portalData && awaitingBuild && (
          <div
            data-testid="overview-tab-content"
            className="min-h-0 flex-1 overflow-y-auto bg-slate-50"
          >
            <div className="mx-auto max-w-2xl px-4 py-8 sm:px-6">
              <PendingReviewCard businessName={session.businessName} />
            </div>
          </div>
        )}

        {/* Overview tab — no portal data (edge case) */}
        {activeTab === "overview" && !portalData && !awaitingBuild && (
          <div className="flex flex-1 items-center justify-center text-slate-400 text-sm">
            Unable to load portal data. &nbsp;
            <button
              type="button"
              onClick={() => router.refresh()}
              className="underline hover:text-slate-600"
            >
              Retry
            </button>
          </div>
        )}

        {/* Edit or History tab — EditorShell */}
        {(activeTab === "edit" || activeTab === "history") && editorProps && (
          <div data-testid="editor-tab-content" className="flex flex-1 min-h-0">
            <EditorShell
              session={session}
              initialFields={editorProps.initialFields}
              initialHistoryOpen={historyOpenOnMount}
            />
          </div>
        )}

        {/* Edge case: edit tab but no editorProps */}
        {(activeTab === "edit" || activeTab === "history") && !editorProps && (
          <div className="flex flex-1 items-center justify-center text-slate-400 text-sm">
            Loading editor…
          </div>
        )}

        {/* Layout tab (B3) */}
        {activeTab === "layout" && (
          <div data-testid="layout-tab-content" className="flex flex-1 min-h-0">
            <LayoutTab
              reviewToken={session.reviewToken}
              variantIndex={session.selectedVariantIndex}
              sections={layoutSections ?? null}
              locked={session.permissions.isLocked || session.approvalLocked}
            />
          </div>
        )}

        {/* Billing tab */}
        {activeTab === "billing" && (
          <div
            data-testid="billing-tab-content"
            className="flex flex-1 min-h-0"
          >
            <BillingTab
              tenantId={session.tenantId}
              reviewToken={session.reviewToken}
              billingStatus={resolvedBillingStatus}
              checkoutSuccess={checkoutSuccess}
              funnelStage={launchState?.funnelStage ?? portalData?.siteStatus.funnelStage ?? null}
              launchHeld={launchState?.held ?? portalData?.siteStatus.launchHeld ?? false}
            />
          </div>
        )}

        {/* Leads tab (B5) */}
        {activeTab === "leads" && (
          <div data-testid="leads-tab-content" className="flex flex-1 min-h-0">
            <LeadsTab items={leads ?? []} error={leadsError ?? null} />
          </div>
        )}

        {/* Audits tab */}
        {activeTab === "audits" && (
          <div data-testid="audits-tab-content" className="flex flex-1 min-h-0">
            <AuditHistoryTab items={auditHistory ?? []} />
          </div>
        )}
      </div>
    </div>
  );
}
