import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isAwaitingBuild,
  isEditorTab,
  normalizeBrandConfigForProfileCheck,
  resolvePortalTab,
} from "./portal-state";

const none = { selectedVariantIndex: null, approvalAt: null, approvalLocked: false };

test("awaiting build: no variant and nothing approved", () => {
  assert.equal(isAwaitingBuild(none), true);
});

test("not awaiting once a variant exists, or after approval", () => {
  assert.equal(isAwaitingBuild({ ...none, selectedVariantIndex: 1 }), false);
  assert.equal(isAwaitingBuild({ ...none, approvalAt: "2026-12-11T00:00:00Z" }), false);
  assert.equal(isAwaitingBuild({ ...none, approvalLocked: true }), false);
});

test("editor tabs resolve to overview before a build, and pass through after", () => {
  for (const t of ["edit", "layout", "history"]) {
    assert.equal(isEditorTab(t), true);
    assert.equal(resolvePortalTab(t, none), "overview");
    assert.equal(resolvePortalTab(t, { ...none, selectedVariantIndex: 1 }), t);
  }
  for (const t of ["overview", "billing", "audits", "leads"]) {
    assert.equal(isEditorTab(t), false);
    assert.equal(resolvePortalTab(t, none), t);
  }
});

test("wiring: page redirects tabs via resolvePortalTab, shell hides editor tabs, home shows pending card", () => {
  const page = readFileSync("app/edit/[reviewToken]/page.tsx", "utf8");
  const shell = readFileSync("app/edit/[reviewToken]/portal-shell.tsx", "utf8");
  const home = readFileSync("app/edit/[reviewToken]/portal-home.tsx", "utf8");
  assert.ok(/resolvePortalTab\(requestedTab, session\)/.test(page));
  assert.ok(/visibleTabs\.map/.test(shell) && /isEditorTab/.test(shell));
  assert.ok(/awaitingBuild=\{awaitingBuild\}/.test(shell));
  assert.ok(/PendingReviewCard/.test(home) && /free starter build/i.test(home));
});

test("success page copies the stable waas portal link", () => {
  const src = readFileSync("app/get-started/onboarding-success.tsx", "utf8");
  assert.ok(/getPortalUrl\(reviewToken\)/.test(src));
  assert.ok(/copyTextToClipboard\(portalHref\)/.test(src));
});

test("normalizeBrandConfigForProfileCheck backfills tagline from content.usp without overwriting explicit tagline", () => {
  const fromUsp = normalizeBrandConfigForProfileCheck({
    tagline: null,
    content: { usp: "24/7 licensed Chicago plumbers" },
  });
  assert.equal(fromUsp.tagline, "24/7 licensed Chicago plumbers");

  const keepsExplicit = normalizeBrandConfigForProfileCheck({
    tagline: "Fast, honest plumbing",
    content: { usp: "24/7 licensed Chicago plumbers" },
  });
  assert.equal(keepsExplicit.tagline, "Fast, honest plumbing");
});

test("normalizeBrandConfigForProfileCheck recognizes alternate service/audience/contact keys without fabricating missing fields", () => {
  const input = {
    tagline: "",
    content: { usp: "Same-day plumbing", target_audience: "Homeowners" },
    services: [
      "Emergency Plumbing",
      "Drain Cleaning",
      { name: "Water Heater Repair" },
      { title: "Leak Detection" },
      { label: "Sewer Line Repair" },
    ],
    contact: { email: "owner@example.com", phone: null },
    intake_profile: {
      services_offered: null,
      business_hours: null,
      target_audience: null,
    },
  };

  const normalized = normalizeBrandConfigForProfileCheck(input);
  assert.equal(normalized.tagline, "Same-day plumbing");
  assert.equal(
    normalized.intake_profile.services_offered,
    "Emergency Plumbing, Drain Cleaning, Water Heater Repair, Leak Detection, Sewer Line Repair",
  );
  assert.equal(normalized.intake_profile.target_audience, "Homeowners");
  // Genuinely uncollected fields must stay null/missing (never fabricated)
  assert.equal(normalized.contact.phone, null);
  assert.equal(normalized.intake_profile.business_hours, null);
  // Input object must not be mutated
  assert.equal(input.tagline, "");
  assert.equal(input.intake_profile.services_offered, null);
});

test("wiring: data-carry fixes in portal-home, complete-profile-card, ReadinessChips, onboarding, and admin tenant detail", () => {
  const home = readFileSync("app/edit/[reviewToken]/portal-home.tsx", "utf8");
  const completeCard = readFileSync(
    "app/edit/[reviewToken]/complete-profile-card.tsx",
    "utf8",
  );
  const readinessChips = readFileSync(
    "components/waas/admin/ReadinessChips.tsx",
    "utf8",
  );
  const step1 = readFileSync("lib/waas/actions/onboarding/steps-1-3.ts", "utf8");
  const adminPage = readFileSync(
    "app/admin/dashboard/[tenantId]/page.tsx",
    "utf8",
  );
  assert.ok(
    /normalizeBrandConfigForProfileCheck\(data\.brandConfig \?\? \{\}\)/.test(
      home,
    ),
  );
  assert.ok(
    /normalizeBrandConfigForProfileCheck/.test(completeCard) &&
      /intake\.services_offered/.test(completeCard) &&
      /contact\.phone/.test(completeCard),
  );
  assert.ok(
    /domain_wishlist/.test(readinessChips) &&
      /domain_requests/.test(readinessChips),
  );
  assert.ok(/city:\s*data\.city/.test(step1));
  assert.ok(/state:\s*data\.state/.test(step1));
  assert.ok(/zip:\s*data\.zip/.test(step1));
  assert.ok(/origin_audit_id/.test(step1));
  assert.ok(/brandContact\?\.city\?\.trim\(\)/.test(adminPage));
  assert.ok(/tenant\.target_location\?\.trim\(\)/.test(adminPage));
  assert.ok(/domain_requests:\s*domainRequests/.test(adminPage));
  assert.ok(/auditLinkStatus === "detached_mismatch"/.test(adminPage));
});
