import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  isAwaitingBuild,
  isEditorTab,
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
  assert.ok(/PendingReviewCard/.test(home) && /Within 1 hour/.test(home));
});

test("success page copies the stable waas portal link", () => {
  const src = readFileSync("app/get-started/onboarding-success.tsx", "utf8");
  assert.ok(/getPortalUrl\(reviewToken\)/.test(src));
  assert.ok(/navigator\.clipboard\s*\.writeText\(portalHref\)/.test(src));
});
