import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("computeDeployReadiness reaches registry layout fallback when site_templates.default_layout_json is absent", () => {
  const report = computeDeployReadiness(
    {
      id: "tenant-consolidated",
      slug: "consolidated-tenant",
      calendly_url: null,
      submitted_by_email: "owner@example.com",
      brand_config: {
        business_name: "Consolidated Plumbing",
        selected_template_slug: "emergency",
        contact: { phone: "555-010-2470", email: "owner@example.com" },
      },
    },
    {
      template_id: "tpl-emergency-uuid",
      client_selected_template_slug: "emergency",
      active_sections_json: [],
      meta_title: "Consolidated Plumbing — 24/7 Emergency Services",
      meta_description:
        "Fast 24/7 emergency plumbing services across Lake County with rapid response times.",
      og_image_url: null,
      custom_css: "",
      // Consolidated schema has site_templates.slug without default_layout_json
      site_templates: { slug: "emergency" },
    },
  );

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

test("deploy.ts and portal.ts do not select absent site_templates.default_layout_json", () => {
  for (const relPath of [
    "lib/waas/actions/admin/deploy.ts",
    "lib/waas/actions/client-edit/portal.ts",
  ]) {
    const src = readFileSync(relPath, "utf8");
    assert.ok(
      !/site_templates\([^)]*default_layout_json/.test(src),
      `${relPath} must not select absent site_templates.default_layout_json`,
    );
  }
});

test("computeDeployReadiness requires template_id even if active_sections_json and registry slug exist", () => {
  const emergency = getTemplate("emergency");
  const report = computeDeployReadiness(
    {
      id: "tenant-unlinked",
      slug: "unlinked-tenant",
      submitted_by_email: "owner@example.com",
      brand_config: { selected_template_slug: "emergency" },
    },
    {
      template_id: null,
      client_selected_template_slug: "emergency",
      active_sections_json: emergency.default_layout_json,
      meta_title: "Unlinked Tenant Website Title Long Enough",
      meta_description:
        "A description that is comfortably over seventy characters long so metadata passes.",
      site_templates: null,
    },
  );

  assert.equal(
    report.checks.find((c) => c.id === "template_selected")?.status,
    "fail",
  );
  assert.equal(report.ready, false);
});

test("buildAdminPreviewUrl supports ?source=active for active-config admin previews", () => {
  assert.equal(
    buildAdminPreviewUrl({
      reviewToken: "tok_abc123",
      slug: "demo-plumbing",
      source: "active",
    }),
    "/edit/tok_abc123/preview?source=active",
  );
});

test("vercel.json allows same-origin framing on /edit/:reviewToken/preview while keeping DENY elsewhere", () => {
  const cfg = JSON.parse(readFileSync("vercel.json", "utf8")) as {
    headers?: Array<{
      source: string;
      headers: Array<{ key: string; value: string }>;
    }>;
  };
  const globalRule = cfg.headers?.find((h) => h.source === "/(.*)");
  const previewRule = cfg.headers?.find(
    (h) => h.source === "/edit/:reviewToken/preview",
  );
  assert.equal(
    globalRule?.headers.find((h) => h.key === "X-Frame-Options")?.value,
    "DENY",
  );
  assert.equal(
    previewRule?.headers.find((h) => h.key === "X-Frame-Options")?.value,
    "SAMEORIGIN",
  );
  assert.equal(
    previewRule?.headers.find((h) => h.key === "Content-Security-Policy")
      ?.value,
    "frame-ancestors 'self'",
  );
});

test("token-gated preview mounts ThemeProvider, SiteHeader, and SiteFooter", () => {
  const src = readFileSync("app/edit/[reviewToken]/preview/page.tsx", "utf8");
  assert.ok(/<ThemeProvider\b/.test(src));
  assert.ok(/<SiteHeader\b/.test(src));
  assert.ok(/<SiteFooter\b/.test(src));
});

test("computeDeployReadiness keeps packageSummary.sectionCount identical to enabledSections.length", () => {
  const sections = [
    { section: "hero", enabled: true, order: 1, config: {} },
    { section: "answer-first-aeo", enabled: true, order: 2, config: {} },
    { section: "bento-emergency", enabled: true, order: 3, config: {} },
    { section: "services", enabled: true, order: 4, config: {} },
    { section: "trust", enabled: true, order: 5, config: {} },
    { section: "financing", enabled: true, order: 6, config: {} },
    { section: "booking", enabled: true, order: 7, config: {} },
    { section: "reviews", enabled: true, order: 8, config: {} },
    { section: "about", enabled: true, order: 9, config: {} },
    { section: "faq", enabled: true, order: 10, config: {} },
    { section: "how-it-works", enabled: true, order: 11, config: {} },
    { section: "gallery", enabled: false, order: 12, config: {} },
    { section: "   ", enabled: true, order: 13, config: {} },
  ];

  const report = computeDeployReadiness(
    {
      id: "tenant-11",
      slug: "eleven-sections",
      submitted_by_email: "owner@example.com",
      brand_config: { selected_template_slug: "emergency" },
    },
    {
      template_id: "tpl-emergency-uuid",
      client_selected_template_slug: "emergency",
      active_sections_json: sections,
      meta_title: "Eleven Sections Plumbing — Emergency Service",
      meta_description:
        "Fast 24/7 emergency plumbing services across Chicago with transparent upfront pricing.",
      site_templates: { slug: "emergency" },
    },
  );

  assert.equal(report.packageSummary.enabledSections.length, 11);
  assert.equal(
    report.packageSummary.sectionCount,
    report.packageSummary.enabledSections.length,
  );
  const countCheck = report.checks.find(
    (c) => c.id === "performance_section_count",
  );
  assert.match(countCheck?.detail ?? "", /\(11\)/);
});
