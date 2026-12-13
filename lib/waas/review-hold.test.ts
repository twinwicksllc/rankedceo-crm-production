import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildJourneySteps } from "../../app/edit/[reviewToken]/status-strip";
import type { TenantPortalSiteStatus } from "./actions/client-edit";
import {
  clearReviewHold,
  getReviewHold,
  holdTenantForReview,
  isLaunchBlocked,
  isLaunchPaused,
  isMissingColumn,
  parseReviewHold,
  setReviewHold,
  HOLD_REASON_MAX,
} from "./review-hold";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

// Minimal fake of the query builder: records updates, resolves to a canned result.
function fake(result: { data?: unknown; error: { message: string } | null }) {
  const updates: unknown[] = [];
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.update = (v: unknown) => {
    updates.push(v);
    return q;
  };
  q.maybeSingle = () => Promise.resolve(result);
  q.then = (resolve: (v: unknown) => unknown) => resolve(result);
  return { client: { from: () => q } as never, updates };
}

describe("parseReviewHold / isLaunchPaused", () => {
  it("is not held for null, empty and pre-migration rows", () => {
    for (const row of [null, undefined, {}, { review_hold: false }, { review_hold: "yes" }]) {
      assert.equal(parseReviewHold(row).held, false);
    }
    assert.equal(isLaunchPaused(null), false);
  });
  it("reads a held row", () => {
    const h = parseReviewHold({ review_hold: true, review_hold_reason: "abuse?", review_hold_at: "2026-12-13T00:00:00Z", review_hold_by: "system" });
    assert.deepEqual(h, { held: true, unknown: false, reason: "abuse?", heldAt: "2026-12-13T00:00:00Z", heldBy: "system" });
    assert.equal(isLaunchPaused(h), true);
  });
});

describe("isLaunchBlocked / isMissingColumn", () => {
  it("blocks when held or unknown, passes only when clearly not held", () => {
    assert.equal(isLaunchBlocked({ held: true, unknown: false }), true);
    assert.equal(isLaunchBlocked({ held: false, unknown: true }), true);
    assert.equal(isLaunchBlocked({ held: false, unknown: false }), false);
    assert.equal(isLaunchBlocked(null), true);
    // the portal display stays lenient on unknown
    assert.equal(isLaunchPaused({ held: false }), false);
  });
  it("matches only the missing review_hold column", () => {
    assert.equal(isMissingColumn("column tenants.review_hold does not exist"), true);
    assert.equal(isMissingColumn("permission denied for table tenants"), false);
    assert.equal(isMissingColumn("schema cache stale"), false);
    assert.equal(isMissingColumn(undefined), false);
  });
});

describe("getReviewHold", () => {
  it("reads not held (and not unknown) when the column is missing", async () => {
    for (const message of [
      "column tenants.review_hold does not exist",
      "Could not find the 'review_hold' column of 'tenants' in the schema cache",
    ]) {
      const { client } = fake({ error: { message } });
      const h = await getReviewHold(client, "t1");
      assert.equal(h.held, false);
      assert.equal(h.unknown, false);
    }
  });
  it("returns unknown for any other read error, and for a throw", async () => {
    for (const message of ["connection reset", "permission denied for table tenants", "schema cache stale"]) {
      const { client } = fake({ error: { message } });
      const h = await getReviewHold(client, "t1");
      assert.equal(h.held, false);
      assert.equal(h.unknown, true);
    }
    const throwing = { from: () => { throw new Error("boom"); } } as never;
    assert.equal((await getReviewHold(throwing, "t1")).unknown, true);
  });
  it("returns the stored hold", async () => {
    const { client } = fake({ data: { review_hold: true }, error: null });
    assert.equal((await getReviewHold(client, "t1")).held, true);
  });
});

describe("setReviewHold / clearReviewHold", () => {
  it("places a hold with who, when and a trimmed reason", async () => {
    const { client, updates } = fake({ error: null });
    const r = await setReviewHold(client, "t1", "admin-1", `  ${"x".repeat(HOLD_REASON_MAX + 50)}  `);
    assert.deepEqual(r, { ok: true });
    const u = updates[0] as Record<string, unknown>;
    assert.equal(u.review_hold, true);
    assert.equal(u.review_hold_by, "admin-1");
    assert.equal((u.review_hold_reason as string).length, HOLD_REASON_MAX);
    assert.ok(u.review_hold_at);
  });
  it("release clears everything", async () => {
    const { client, updates } = fake({ error: null });
    assert.deepEqual(await clearReviewHold(client, "t1"), { ok: true });
    assert.deepEqual(updates[0], { review_hold: false, review_hold_reason: null, review_hold_at: null, review_hold_by: null });
  });
  it("no-ops with column_missing before migration 038", async () => {
    const { client } = fake({ error: { message: "Could not find the 'review_hold' column of 'tenants' in the schema cache" } });
    assert.deepEqual(await setReviewHold(client, "t1", "a"), { ok: false, reason: "column_missing" });
    assert.deepEqual(await clearReviewHold(client, "t1"), { ok: false, reason: "column_missing" });
  });
  it("rejects missing input and reports db errors", async () => {
    const { client } = fake({ error: { message: "boom" } });
    assert.deepEqual(await setReviewHold(client, "", "a"), { ok: false, reason: "invalid_input" });
    assert.deepEqual(await setReviewHold(client, "t1", "a"), { ok: false, reason: "db_error" });
  });
  it("the payment-webhook helper holds as 'system'", async () => {
    const { client, updates } = fake({ error: null });
    await holdTenantForReview(client, "t1", "paid, failed check");
    assert.equal((updates[0] as Record<string, unknown>).review_hold_by, "system");
  });
});

describe("F3 wiring (source checks)", () => {
  it("admin hold and release actions are admin-guarded", () => {
    const src = read("lib/waas/actions/admin/review-hold.ts");
    assert.equal((src.match(/adminGuard\(\)/g) ?? []).length, 2);
  });
  it("the portal has no Approve & Publish button or approval-gate copy", () => {
    const shell = read("app/edit/[reviewToken]/editor-shell.tsx");
    assert.doesNotMatch(shell, /Approve &amp; Publish/);
    const strip = read("app/edit/[reviewToken]/status-strip.tsx");
    assert.doesNotMatch(strip, /Team Check|Sent for Review|click Approve/);
    const panel = read("app/edit/[reviewToken]/approval-panel.tsx");
    assert.doesNotMatch(panel, /PaymentGate|submitClientApproval/);
  });
  it("deploySite refuses a held tenant, after the admin guard and before readiness", () => {
    const src = read("lib/waas/actions/admin/deploy.ts");
    const fn = src.slice(src.indexOf("export async function deploySite"));
    const guard = fn.indexOf("adminGuard()");
    const hold = fn.indexOf("getReviewHold(");
    const ready = fn.indexOf("getDeployReadiness(");
    assert.ok(guard >= 0 && guard < hold && hold < ready);
    assert.match(fn, /isLaunchBlocked\(hold\)/);
    assert.match(fn, /Release the hold before deploying/);
  });
  it("the admin Deploy button is disabled for held tenants", () => {
    assert.match(read("app/admin/dashboard/[tenantId]/deploy-site-button.tsx"), /disabled=\{checking \|\| held\}/);
    assert.match(read("app/admin/dashboard/[tenantId]/page.tsx"), /held=\{parseReviewHold\(tenant\)\.held\}/);
  });
  it("submitClientApproval fails closed through isLaunchBlocked", () => {
    assert.match(read("lib/waas/actions/client-edit/approval.ts"), /isLaunchBlocked\(hold\)/);
  });
  it("the portal CTA no longer tells prospects to approve", () => {
    assert.doesNotMatch(read("app/edit/[reviewToken]/portal-home.tsx"), /approve when/i);
  });
  it("a held tenant sees the neutral card and cannot approve server-side", () => {
    const home = read("app/edit/[reviewToken]/portal-home.tsx");
    assert.match(home, /held=\{siteStatus\.launchHeld\}/);
    assert.match(read("app/edit/[reviewToken]/launch-card.tsx"), /HOLD_NEUTRAL_MESSAGE/);
    const approval = read("lib/waas/actions/client-edit/approval.ts");
    assert.match(approval, /getReviewHold/);
    // the prospect-facing card never exposes the admin reason
    assert.doesNotMatch(home, /review_hold_reason/);
  });
});

const baseStatus: TenantPortalSiteStatus = {
  tenantStatus: "pending_review",
  variantLabel: "Design A",
  templateSlug: "default",
  liveSubdomain: null,
  liveDomain: null,
  approvalAt: null,
  approvalLocked: false,
  lastClientEdit: null,
  initialBuildCompletedAt: "2026-12-12T00:00:00Z",
  aiEnhancementStatus: null,
  templateSlugDisplay: "default",
  tenantCreatedAt: "2026-12-11T00:00:00Z",
  launchHeld: false,
  funnelStage: "free_build_ready",
};

describe("status strip Launch step", () => {
  const launch = (s: TenantPortalSiteStatus) => buildJourneySteps(s).find((x) => x.key === "launch")!;
  it("is active with a prompt when the build is ready and not held", () => {
    assert.equal(launch(baseStatus).state, "active");
    assert.ok(launch(baseStatus).sla);
  });
  it("goes neutral with no prompt while held", () => {
    const l = launch({ ...baseStatus, launchHeld: true });
    assert.equal(l.state, "pending");
    assert.equal(l.sla, "");
  });
});
