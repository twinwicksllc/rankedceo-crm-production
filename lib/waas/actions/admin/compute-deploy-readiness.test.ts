import test from "node:test";
import assert from "node:assert/strict";
import { computeDeployReadiness } from "./compute-deploy-readiness";
import { getTemplate } from "@/lib/waas/templates/registry";
import {
  buildAdminPreviewUrl,
  buildClientPreviewUrl,
} from "@/lib/waas/templates/preview-url";
import {
  buildJourneySteps,
  isStarterBuildReady,
} from "@/app/edit/[reviewToken]/build-status";
import type { TenantPortalSiteStatus } from "@/lib/waas/actions/client-edit";

test("computeDeployReadiness passes Template linked and Core sections enabled for a freshly built tenant", () => {
  const emergency = getTemplate("emergency");
  const tenantRow = {
    id: "tenant-1",
    slug: "walkthrough-demo-plumbing-llc-qqf6x",
    calendly_url: null,
    submitted_by_email: "owner@example.com",
    brand_config: {
      business_name: "Walkthrough Demo Plumbing LLC",
      selected_template_slug: "emergency",
      contact: { phone: "555-010-2470", email: "owner@example.com" },
    },
  };
  const configRow = {
    template_id: "tpl-emergency-uuid",
    client_selected_template_slug: "emergency",
    active_sections_json: emergency.default_layout_json,
    meta_title: "Walkthrough Demo Plumbing LLC — 24/7 Emergency Plumbing",
    meta_description:
      "Fast 24/7 emergency plumbing in Lake Villa, IL. Licensed technicians on call day and night.",
    og_image_url: null,
    custom_css: "",
    site_templates: {
      slug: "emergency",
      default_layout_json: emergency.default_layout_json,
    },
  };

  const report = computeDeployReadiness(tenantRow, configRow);
  assert.equal(report.packageSummary.selectedTemplateSlug, "emergency");
  assert.ok(report.packageSummary.sectionCount > 0);
  assert.equal(
    report.checks.find((c) => c.id === "template_selected")?.status,
    "pass",
  );
  assert.equal(
    report.checks.find((c) => c.id === "core_sections")?.status,
    "pass",
  );
  assert.equal(report.ready, true);
});

test("computeDeployReadiness fails Template linked and Core sections enabled for an unbuilt tenant", () => {
  const report = computeDeployReadiness(
    {
      id: "tenant-empty",
      slug: "empty-tenant",
      submitted_by_email: "owner@example.com",
      brand_config: {},
    },
    {
      template_id: null,
      client_selected_template_slug: null,
      active_sections_json: [],
      meta_title: "Empty Tenant Website Title Long Enough",
      meta_description:
        "A description that is comfortably over seventy characters long so metadata passes.",
      site_templates: null,
    },
  );

  assert.equal(report.packageSummary.sectionCount, 0);
  assert.equal(
    report.checks.find((c) => c.id === "template_selected")?.status,
    "fail",
  );
  assert.equal(
    report.checks.find((c) => c.id === "core_sections")?.status,
    "fail",
  );
  assert.equal(report.ready, false);
});

test("buildAdminPreviewUrl never targets app.rankedceo.com and prefers token-gated preview route", () => {
  const urlWithToken = buildAdminPreviewUrl({
    reviewToken: "tok_abc123",
    slug: "walkthrough-demo-plumbing-llc-qqf6x",
  });
  assert.equal(urlWithToken, "/edit/tok_abc123/preview");
  assert.ok(!urlWithToken?.includes("app.rankedceo.com"));

  const urlWithoutToken = buildAdminPreviewUrl({
    reviewToken: null,
    slug: "walkthrough-demo-plumbing-llc-qqf6x",
  });
  assert.equal(urlWithoutToken, "/_sites/walkthrough-demo-plumbing-llc-qqf6x");
  assert.ok(!urlWithoutToken?.includes("app.rankedceo.com"));

  assert.equal(buildClientPreviewUrl("tok_abc123"), "/edit/tok_abc123/preview");
});

test("portal build status reflects completion at free_build_ready and later instead of staying In progress", () => {
  const baseStatus = {
    tenantStatus: "pending_review",
    tenantCreatedAt: "2026-12-27T00:00:00.000Z",
    initialBuildCompletedAt: null,
    funnelStage: "free_build_ready",
    approvalAt: null,
    approvalLocked: false,
    launchHeld: false,
  } as unknown as TenantPortalSiteStatus;

  assert.equal(isStarterBuildReady(baseStatus), true);
  const steps = buildJourneySteps(baseStatus);
  const builtStep = steps.find((s) => s.key === "built");
  const launchStep = steps.find((s) => s.key === "launch");
  assert.equal(builtStep?.state, "complete");
  assert.equal(launchStep?.state, "active");
  assert.equal(launchStep?.activeLabel, "Ready");

  const paidSteps = buildJourneySteps({
    ...baseStatus,
    funnelStage: "paid_in_polish_queue",
  } as unknown as TenantPortalSiteStatus);
  assert.equal(paidSteps.find((s) => s.key === "built")?.state, "complete");
  assert.equal(paidSteps.find((s) => s.key === "launch")?.state, "complete");

  const stillBuildingSteps = buildJourneySteps({
    ...baseStatus,
    funnelStage: "onboarded",
    initialBuildCompletedAt: null,
  } as unknown as TenantPortalSiteStatus);
  assert.equal(stillBuildingSteps.find((s) => s.key === "built")?.state, "active");
});
