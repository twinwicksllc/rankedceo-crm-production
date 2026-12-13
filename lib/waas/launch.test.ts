import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildLaunchSessionParams,
  formatLaunchAmount,
  launchBlockReason,
  launchCardState,
  LAUNCH_PRICE_ENV,
  parseLaunchSession,
} from "./launch";
import { applyLaunchPayment, launchOutcomeNeedsRetry } from "./launch-payment";
import { loadLaunchState } from "./launch-state";
import { readLaunchOffer, startLaunchCheckout, type LaunchStripe } from "./launch-checkout";
import { renderEmailTemplate } from "./services/email-templates";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

// ---------------------------------------------------------------------------
// Pure rules
// ---------------------------------------------------------------------------

describe("launchBlockReason", () => {
  const ok = { held: false, holdUnknown: false };
  it("only free_build_ready with a clear hold can launch", () => {
    assert.equal(launchBlockReason({ funnelStage: "free_build_ready", ...ok }), null);
    for (const stage of [null, undefined, "onboarded", "junk"]) {
      assert.equal(launchBlockReason({ funnelStage: stage, ...ok }), "not_ready");
    }
  });
  it("already paid or live is never offered again", () => {
    assert.equal(launchBlockReason({ funnelStage: "paid_in_polish_queue", ...ok }), "already_paid");
    assert.equal(launchBlockReason({ funnelStage: "live", ...ok }), "already_paid");
  });
  it("held and unknown both block (fail closed)", () => {
    assert.equal(launchBlockReason({ funnelStage: "free_build_ready", held: true, holdUnknown: false }), "held");
    assert.equal(launchBlockReason({ funnelStage: "free_build_ready", held: false, holdUnknown: true }), "hold_unknown");
  });
});

describe("formatLaunchAmount", () => {
  it("formats Stripe minor units, and is null when unreadable", () => {
    assert.equal(formatLaunchAmount(100, "usd"), "$1.00");
    assert.equal(formatLaunchAmount(null, "usd"), null);
    assert.equal(formatLaunchAmount(100, null), null);
    assert.equal(formatLaunchAmount(100, "not-a-currency"), null);
  });
});

describe("buildLaunchSessionParams", () => {
  const params = buildLaunchSessionParams({
    priceId: "price_X",
    tenantId: "t1",
    successUrl: "https://waas.example/edit/tok?tab=overview&launch=success",
    cancelUrl: "https://waas.example/edit/tok?tab=overview&launch=cancelled",
    customerEmail: "a@b.co",
  });
  it("is a one-time payment, not a subscription", () => {
    assert.equal(params.mode, "payment");
    assert.deepEqual(params.line_items, [{ price: "price_X", quantity: 1 }]);
  });
  it("carries funnel=launch and the tenant id on the session and the payment", () => {
    assert.deepEqual(params.metadata, { funnel: "launch", waas_tenant_id: "t1" });
    assert.deepEqual(params.payment_intent_data.metadata, params.metadata);
    assert.equal(params.client_reference_id, "t1");
  });
  it("never sets an amount (the price lives in Stripe)", () => {
    const json = JSON.stringify(params);
    assert.doesNotMatch(json, /unit_amount|price_data|amount/);
  });
  it("omits customer_email when there is none", () => {
    const p = buildLaunchSessionParams({ priceId: "p", tenantId: "t", successUrl: "s", cancelUrl: "c" });
    assert.equal("customer_email" in p, false);
  });
});

describe("parseLaunchSession", () => {
  const base = { id: "cs_1", mode: "payment", payment_status: "paid", metadata: { funnel: "launch", waas_tenant_id: "t1" } };
  it("accepts a paid launch session", () => {
    assert.deepEqual(parseLaunchSession(base), { kind: "paid", tenantId: "t1", sessionId: "cs_1" });
  });
  it("leaves subscription checkouts to the subscription branch", () => {
    assert.equal(parseLaunchSession({ ...base, mode: "subscription" }).kind, "not_launch");
    assert.equal(parseLaunchSession({ ...base, metadata: { waas_tenant_id: "t1" } }).kind, "not_launch");
  });
  it("does not apply an unpaid session or one without a tenant", () => {
    assert.equal(parseLaunchSession({ ...base, payment_status: "unpaid" }).kind, "unpaid");
    assert.equal(parseLaunchSession({ ...base, metadata: { funnel: "launch" } }).kind, "invalid");
  });
});

describe("launchCardState", () => {
  const f = { held: false, offerAvailable: true, returned: null } as const;
  it("offers launch at free_build_ready only when the price is configured", () => {
    assert.equal(launchCardState({ ...f, funnelStage: "free_build_ready" }), "offer");
    assert.equal(launchCardState({ ...f, funnelStage: "free_build_ready", offerAvailable: false }), "hidden");
    assert.equal(launchCardState({ ...f, funnelStage: "onboarded" }), "hidden");
    assert.equal(launchCardState({ ...f, funnelStage: null }), "hidden");
  });
  it("'payment received' needs the stage the webhook sets, never just the browser return", () => {
    assert.equal(launchCardState({ ...f, funnelStage: "free_build_ready", returned: "success" }), "confirming");
    assert.equal(launchCardState({ ...f, funnelStage: "paid_in_polish_queue", returned: "success" }), "paid");
    assert.equal(launchCardState({ ...f, funnelStage: "paid_in_polish_queue" }), "paid");
  });
  it("a hold shows the neutral message instead of the button, at any pre-paid stage", () => {
    for (const stage of ["free_build_ready", "onboarded", null]) {
      assert.equal(launchCardState({ ...f, funnelStage: stage, held: true }), "held");
    }
    assert.equal(launchCardState({ ...f, funnelStage: "live", held: true }), "hidden");
  });
});

// ---------------------------------------------------------------------------
// Webhook apply: idempotency is the first-class target
// ---------------------------------------------------------------------------

interface Row {
  funnel_stage: string | null;
  launch_paid_at?: string | null;
  launch_checkout_session_id?: string | null;
  review_hold?: boolean;
}

// Stateful fake of the tenants table with advanceFunnelStage's conditional update
// and the partial unique index on launch_checkout_session_id.
function fakeTenants(rows: Record<string, Row>) {
  let updates = 0;
  const client = {
    from: () => ({
      update(values: Record<string, unknown>) {
        const ctx: { id?: string; or?: string } = {};
        const b = {
          eq(_c: string, v: string) { ctx.id = v; return b; },
          or(f: string) { ctx.or = f; return b; },
          select() {
            const row = ctx.id ? rows[ctx.id] : undefined;
            if (!row) return Promise.resolve({ data: [], error: null });
            const allowed = (ctx.or ?? "").match(/in\.\(([^)]*)\)/)?.[1]?.split(",") ?? [];
            const matches = row.funnel_stage === null || allowed.includes(row.funnel_stage);
            if (!matches) return Promise.resolve({ data: [], error: null });
            const sid = values.launch_checkout_session_id as string | undefined;
            if (sid && Object.entries(rows).some(([k, r]) => k !== ctx.id && r.launch_checkout_session_id === sid)) {
              return Promise.resolve({ data: null, error: { message: "duplicate key value violates unique constraint", code: "23505" } });
            }
            updates += 1;
            Object.assign(row, values);
            return Promise.resolve({ data: [{ id: ctx.id }], error: null });
          },
        };
        return b;
      },
      select: () => ({
        eq: (_c: string, id: string) => ({
          maybeSingle: () => Promise.resolve({ data: rows[id] ?? null, error: null }),
        }),
      }),
    }),
  };
  return { client: client as never, rows, updates: () => updates };
}

const paid = (id: string, tenant: string) => ({
  id,
  mode: "payment",
  payment_status: "paid",
  metadata: { funnel: "launch", waas_tenant_id: tenant },
});

describe("applyLaunchPayment", () => {
  it("flips the stage once and records the payment", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready" } });
    const r = await applyLaunchPayment(db.client, paid("cs_1", "t1"), () => "2026-12-13T00:00:00Z");
    assert.deepEqual(r, { outcome: "applied", tenantId: "t1" });
    assert.equal(db.rows.t1.funnel_stage, "paid_in_polish_queue");
    assert.equal(db.rows.t1.launch_paid_at, "2026-12-13T00:00:00Z");
    assert.equal(db.rows.t1.launch_checkout_session_id, "cs_1");
  });

  it("a replayed event flips the stage exactly once and rewrites nothing", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready" } });
    await applyLaunchPayment(db.client, paid("cs_1", "t1"), () => "first");
    const again = await applyLaunchPayment(db.client, paid("cs_1", "t1"), () => "second");
    const third = await applyLaunchPayment(db.client, paid("cs_1", "t1"), () => "third");
    assert.deepEqual(again, { outcome: "replay", tenantId: "t1" });
    assert.deepEqual(third, { outcome: "replay", tenantId: "t1" });
    assert.equal(db.updates(), 1);
    assert.equal(db.rows.t1.launch_paid_at, "first");
  });

  it("a second, different payment for a paid tenant is flagged for a human, not applied", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready" } });
    await applyLaunchPayment(db.client, paid("cs_1", "t1"));
    const dup = await applyLaunchPayment(db.client, paid("cs_2", "t1"));
    assert.deepEqual(dup, { outcome: "duplicate_payment", tenantId: "t1", existingSessionId: "cs_1" });
    assert.equal(db.rows.t1.launch_checkout_session_id, "cs_1");
  });

  it("one Checkout Session can never be applied to two tenants (unique index)", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready" }, t2: { funnel_stage: "free_build_ready" } });
    await applyLaunchPayment(db.client, paid("cs_1", "t1"));
    const r = await applyLaunchPayment(db.client, paid("cs_1", "t2"));
    assert.equal(r.outcome, "error");
    assert.equal(db.rows.t2.funnel_stage, "free_build_ready");
  });

  it("still records a payment for a held tenant and leaves the hold in place", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready", review_hold: true } });
    const r = await applyLaunchPayment(db.client, paid("cs_1", "t1"));
    assert.equal(r.outcome, "applied");
    assert.equal(db.rows.t1.review_hold, true);
  });

  it("ignores unpaid and non-launch sessions without touching the database", async () => {
    const db = fakeTenants({ t1: { funnel_stage: "free_build_ready" } });
    assert.deepEqual(await applyLaunchPayment(db.client, { ...paid("cs_1", "t1"), payment_status: "unpaid" }), { outcome: "ignored", reason: "unpaid" });
    assert.deepEqual(await applyLaunchPayment(db.client, { ...paid("cs_1", "t1"), mode: "subscription" }), { outcome: "ignored", reason: "not_launch" });
    assert.equal(db.updates(), 0);
    assert.equal(db.rows.t1.funnel_stage, "free_build_ready");
  });

  it("reports a missing funnel column instead of throwing", async () => {
    const client = {
      from: () => ({
        update: () => ({
          eq() { return this; },
          or() { return this; },
          select: () => Promise.resolve({ data: null, error: { message: 'column "funnel_stage" does not exist', code: "42703" } }),
        }),
      }),
    } as never;
    const r = await applyLaunchPayment(client, paid("cs_1", "t1"));
    assert.equal(r.outcome, "error");
  });
});

// ---------------------------------------------------------------------------
// Starting checkout: server-side hold + stage checks
// ---------------------------------------------------------------------------

function fakeLaunchClient(opts: {
  tenant?: { funnel_stage: string | null; submitted_by_email?: string | null } | null;
  hold?: Record<string, unknown> | null;
  holdError?: string;
}) {
  return {
    from: () => ({
      select: (cols: string) => ({
        eq: () => ({
          maybeSingle: () =>
            Promise.resolve(
              cols.includes("review_hold")
                ? opts.holdError
                  ? { data: null, error: { message: opts.holdError } }
                  : { data: opts.hold ?? { review_hold: false }, error: null }
                : { data: opts.tenant ?? null, error: null },
            ),
        }),
      }),
    }),
  } as never;
}

function fakeStripe(over: Partial<{ url: string | null; throws: boolean }> = {}) {
  const calls: unknown[] = [];
  const stripe: LaunchStripe = {
    checkout: {
      sessions: {
        create: async (p) => {
          calls.push(p);
          if (over.throws) throw new Error("stripe down");
          return { url: over.url === undefined ? "https://checkout.example/c/1" : over.url };
        },
      },
    },
    prices: { retrieve: async () => ({ unit_amount: 100, currency: "usd" }) },
  };
  return { stripe: () => stripe, calls };
}

const urls = { success: "https://waas.example/s", cancel: "https://waas.example/c" };

describe("startLaunchCheckout", () => {
  const ready = { funnel_stage: "free_build_ready", submitted_by_email: "a@b.co" };

  it("creates a one-time payment session for a ready, clear tenant", async () => {
    const s = fakeStripe();
    const r = await startLaunchCheckout(
      { client: fakeLaunchClient({ tenant: ready }), stripe: s.stripe, priceId: "price_X", returnUrls: urls },
      "t1",
    );
    assert.deepEqual(r, { ok: true, url: "https://checkout.example/c/1" });
    const p = s.calls[0] as Record<string, unknown>;
    assert.equal(p.mode, "payment");
    assert.equal(p.customer_email, "a@b.co");
    assert.deepEqual(p.metadata, { funnel: "launch", waas_tenant_id: "t1" });
    assert.equal(p.success_url, urls.success);
  });

  it("a held tenant cannot start checkout and Stripe is never called", async () => {
    const s = fakeStripe();
    const r = await startLaunchCheckout(
      { client: fakeLaunchClient({ tenant: ready, hold: { review_hold: true } }), stripe: s.stripe, priceId: "p", returnUrls: urls },
      "t1",
    );
    assert.equal(r.ok, false);
    assert.equal(r.ok === false && r.reason, "held");
    assert.equal(s.calls.length, 0);
  });

  it("an unreadable hold fails closed", async () => {
    const s = fakeStripe();
    const r = await startLaunchCheckout(
      { client: fakeLaunchClient({ tenant: ready, holdError: "connection reset" }), stripe: s.stripe, priceId: "p", returnUrls: urls },
      "t1",
    );
    assert.equal(r.ok === false && r.reason, "hold_unknown");
    assert.equal(s.calls.length, 0);
  });

  it("a missing review_hold column (before migration 038) reads as not held", async () => {
    const s = fakeStripe();
    const r = await startLaunchCheckout(
      { client: fakeLaunchClient({ tenant: ready, holdError: "column tenants.review_hold does not exist" }), stripe: s.stripe, priceId: "p", returnUrls: urls },
      "t1",
    );
    assert.equal(r.ok, true);
  });

  it("refuses a tenant that is not ready or has already paid", async () => {
    for (const [stage, reason] of [["onboarded", "not_ready"], [null, "not_ready"], ["paid_in_polish_queue", "already_paid"], ["live", "already_paid"]] as const) {
      const s = fakeStripe();
      const r = await startLaunchCheckout(
        { client: fakeLaunchClient({ tenant: { funnel_stage: stage } }), stripe: s.stripe, priceId: "p", returnUrls: urls },
        "t1",
      );
      assert.equal(r.ok === false && r.reason, reason);
      assert.equal(s.calls.length, 0);
    }
  });

  it("is unavailable without a configured Price id or a real portal link", async () => {
    const s = fakeStripe();
    const c = fakeLaunchClient({ tenant: ready });
    assert.equal((await startLaunchCheckout({ client: c, stripe: s.stripe, priceId: "", returnUrls: urls }, "t1")).ok, false);
    assert.equal((await startLaunchCheckout({ client: c, stripe: s.stripe, priceId: "p", returnUrls: null }, "t1")).ok, false);
    assert.equal(s.calls.length, 0);
  });

  it("turns a Stripe failure or a missing url into a safe error", async () => {
    for (const over of [{ throws: true }, { url: null }]) {
      const r = await startLaunchCheckout(
        { client: fakeLaunchClient({ tenant: ready }), stripe: fakeStripe(over).stripe, priceId: "p", returnUrls: urls },
        "t1",
      );
      assert.equal(r.ok === false && r.reason, "stripe_error");
    }
  });
});

describe("readLaunchOffer", () => {
  it("reads the amount from Stripe, never from code", async () => {
    assert.deepEqual(await readLaunchOffer({ priceId: "p", stripe: fakeStripe().stripe }), { available: true, amountLabel: "$1.00" });
  });
  it("is unavailable without a Price id, and degrades to no amount if Stripe fails", async () => {
    assert.deepEqual(await readLaunchOffer({ priceId: undefined, stripe: fakeStripe().stripe }), { available: false, amountLabel: null });
    const failing = { ...fakeStripe().stripe(), prices: { retrieve: async () => { throw new Error("x"); } } };
    assert.deepEqual(await readLaunchOffer({ priceId: "p", stripe: () => failing }), { available: true, amountLabel: null });
  });
});

// ---------------------------------------------------------------------------
// Wiring (source checks) and copy
// ---------------------------------------------------------------------------

describe("F4 wiring", () => {
  it("the webhook handles the launch session before the subscription branch, and async settlement", () => {
    const src = read("app/api/waas/webhooks/stripe/route.ts");
    assert.ok(src.indexOf("handleLaunchSession(session)") < src.indexOf('session.mode !== "subscription"'));
    assert.match(src, /case "checkout\.session\.async_payment_succeeded"/);
  });
  it("the confirmation email is deduped per Checkout Session with an atomic claim", () => {
    const src = read("app/api/waas/webhooks/stripe/route.ts");
    assert.match(src, /dedupKey: `launch_payment_received:\$\{session\.id\}`/);
    assert.match(src, /claimDedup: true/);
  });
  it("checkout is authorized by the review token, not a client-supplied tenant id", () => {
    const src = read("lib/waas/actions/billing.ts");
    const fn = src.slice(src.indexOf("export async function createLaunchCheckoutSession"));
    assert.match(fn, /resolveClientEditSession\(args\.reviewToken\)/);
    assert.doesNotMatch(fn.slice(0, fn.indexOf("export async function getLaunchOffer")), /args\.tenantId/);
    assert.ok(fn.includes(LAUNCH_PRICE_ENV) || fn.includes("LAUNCH_PRICE_ENV"));
  });
  it("no amount is hardcoded in the launch code", () => {
    for (const f of ["lib/waas/launch.ts", "lib/waas/launch-checkout.ts", "lib/waas/launch-payment.ts", "app/edit/[reviewToken]/launch-card.tsx"]) {
      const src = read(f);
      assert.doesNotMatch(src, /unit_amount\s*:\s*\d|price_data|\$\s?\d/, f);
    }
  });
  it("the portal renders the launch card on the Overview and the Billing tab", () => {
    assert.match(read("app/edit/[reviewToken]/portal-home.tsx"), /<LaunchCard/);
    assert.match(read("app/edit/[reviewToken]/billing-tab.tsx"), /<LaunchCard/);
  });
  it("the confirmation email is honest: no amount, no deadline, no follow-up promise", () => {
    const { subject, html } = renderEmailTemplate("launch_payment_received", { businessName: "Acme", portalUrl: "https://waas.example/edit/x" });
    const text = `${subject} ${html}`;
    assert.match(text, /payment/i);
    assert.doesNotMatch(text, /\$\s?\d|within|hours|days|business day|we'll email|we will email/i);
  });
});

// ---------------------------------------------------------------------------
// Review fixes: retry on error, escaped email, Billing-tab launch state
// ---------------------------------------------------------------------------

describe("webhook retry policy", () => {
  it("only an unrecorded payment (error) asks Stripe to retry", () => {
    assert.equal(launchOutcomeNeedsRetry({ outcome: "error", tenantId: "t", error: "db" }), true);
    for (const o of [
      { outcome: "applied", tenantId: "t" },
      { outcome: "replay", tenantId: "t" },
      { outcome: "duplicate_payment", tenantId: "t", existingSessionId: "cs" },
      { outcome: "ignored", reason: "unpaid" },
    ] as const) {
      assert.equal(launchOutcomeNeedsRetry(o), false, o.outcome);
    }
  });
  it("a database failure while recording yields the error outcome (so a 5xx)", async () => {
    const client = {
      from: () => ({
        update: () => ({
          eq() { return this; },
          or() { return this; },
          select: () => Promise.resolve({ data: null, error: { message: "connection reset" } }),
        }),
      }),
    } as never;
    const r = await applyLaunchPayment(client, paid("cs_1", "t1"));
    assert.equal(launchOutcomeNeedsRetry(r), true);
  });
  it("the route answers 5xx for the retry outcome on both launch events, and a throw on a paid launch retries", () => {
    const src = read("app/api/waas/webhooks/stripe/route.ts");
    assert.match(src, /launch === "retry"\) return LAUNCH_RETRY_RESPONSE\(\)/);
    assert.match(src, /async_payment_succeeded[\s\S]*?=== "retry"[\s\S]*?LAUNCH_RETRY_RESPONSE\(\)/);
    assert.match(src, /status: 500/);
    assert.match(src, /\? "retry"/);
  });
});

describe("launch payment email escaping", () => {
  const hostile = 'Evil <script>alert(1)</script> & "Co"\r\nBcc: x@y.z';
  const out = renderEmailTemplate("launch_payment_received", { businessName: hostile, portalUrl: 'https://x.example/"><img src=x>' });
  it("escapes the business name and portal link in the HTML", () => {
    assert.doesNotMatch(out.html, /<script>|<img src=x>/);
    assert.match(out.html, /&lt;script&gt;/);
    assert.match(out.html, /&amp; &quot;Co&quot;/);
  });
  it("strips control characters from the subject so it cannot inject a header", () => {
    assert.doesNotMatch(out.subject, /[\r\n\u0000-\u001f]/);
    assert.match(out.subject, /^We received your payment for Evil/);
  });
  it("falls back to a neutral name when the business name is empty or only control characters", () => {
    assert.equal(renderEmailTemplate("launch_payment_received", { businessName: "\r\n\t" }).subject, "We received your payment for your website");
    assert.equal(renderEmailTemplate("launch_payment_received", {}).subject, "We received your payment for your website");
  });
});

describe("Billing tab launch state", () => {
  it("loadLaunchState returns the stage and hold from the database", async () => {
    const client = {
      from: () => ({
        select: (cols: string) => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: cols.includes("review_hold") ? { review_hold: true } : { funnel_stage: "free_build_ready" },
                error: null,
              }),
          }),
        }),
      }),
    } as never;
    assert.deepEqual(await loadLaunchState(client, "t1"), { funnelStage: "free_build_ready", held: true });
  });
  it("never throws: problems read as no stage and not held", async () => {
    const throwing = { from: () => { throw new Error("boom"); } } as never;
    assert.deepEqual(await loadLaunchState(throwing, "t1"), { funnelStage: null, held: false });
  });
  it("the billing branch of the page loads it and the shell prefers it over null portal data", () => {
    const page = read("app/edit/[reviewToken]/page.tsx");
    const billing = page.slice(page.indexOf('if (tab === "billing")'), page.indexOf("Tab: audits"));
    assert.match(billing, /loadBillingLaunchState\(session\.tenantId\)/);
    assert.match(billing, /launchState=\{launchState\}/);
    const shell = read("app/edit/[reviewToken]/portal-shell.tsx");
    assert.match(shell, /funnelStage=\{launchState\?\.funnelStage \?\? portalData\?\.siteStatus\.funnelStage \?\? null\}/);
    assert.match(shell, /launchHeld=\{launchState\?\.held \?\? portalData\?\.siteStatus\.launchHeld \?\? false\}/);
  });
});
