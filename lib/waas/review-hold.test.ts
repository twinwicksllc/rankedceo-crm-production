import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clearReviewHold,
  getReviewHold,
  holdTenantForReview,
  isLaunchPaused,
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
    assert.deepEqual(h, { held: true, reason: "abuse?", heldAt: "2026-12-13T00:00:00Z", heldBy: "system" });
    assert.equal(isLaunchPaused(h), true);
  });
});

describe("getReviewHold", () => {
  it("fails open when the column is missing or the query errors", async () => {
    const { client } = fake({ error: { message: "column tenants.review_hold does not exist" } });
    assert.equal((await getReviewHold(client, "t1")).held, false);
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
  it("a held tenant sees the neutral card and cannot approve server-side", () => {
    const home = read("app/edit/[reviewToken]/portal-home.tsx");
    assert.match(home, /siteStatus\.launchHeld && <HeldLaunchCard/);
    const approval = read("lib/waas/actions/client-edit/approval.ts");
    assert.match(approval, /getReviewHold/);
    // the prospect-facing card never exposes the admin reason
    assert.doesNotMatch(home, /review_hold_reason/);
  });
});
