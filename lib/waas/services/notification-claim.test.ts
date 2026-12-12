import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sendTenantNotification } from "./notifications";
import { renderEmailTemplate } from "./email-templates";

const T = "11111111-1111-1111-1111-111111111111";
const KEY = `onboarding_submitted:${T}`;

// ---------------------------------------------------------------------------
// An in-memory notification_log behind a fake fetch. It enforces the partial
// unique index (one 'claimed' row per dedup_key) and the status CHECK, the same
// way the database will once waas-notification-dedup-index is applied.
// ---------------------------------------------------------------------------

type Row = Record<string, unknown> & {
  id: string;
  status: string;
  dedup_key: string | null;
  provider: string | null;
  created_at: string;
};
let rows: Row[] = [];
let seq = 0;
let sendgridCalls = 0;
let resendCalls = 0;
let sendgridDelayMs = 0;
let sendgridStatus = 202;
let claimedAllowed = true; // false = the CHECK / index SQL has not been applied

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  rows = [];
  seq = 0;
  sendgridCalls = 0;
  resendCalls = 0;
  sendgridDelayMs = 0;
  sendgridStatus = 202;
  claimedAllowed = true;
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://waas.supabase.test";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  process.env.SENDGRID_API_KEY = "SG.test";
  delete process.env.RESEND_API_KEY;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = init?.method ?? "GET";
    const wantsObject = (new Headers(init?.headers).get("accept") ?? "").includes(
      "vnd.pgrst.object",
    );

    if (url.host === "api.sendgrid.com") {
      sendgridCalls += 1;
      if (sendgridDelayMs) await new Promise((r) => setTimeout(r, sendgridDelayMs));
      return sendgridStatus === 202
        ? new Response(null, { status: 202, headers: { "X-Message-Id": `sg-${sendgridCalls}` } })
        : new Response("boom", { status: sendgridStatus });
    }
    if (url.host === "api.resend.com") {
      resendCalls += 1;
      return json({ id: "re-1" });
    }
    if (!url.pathname.endsWith("/rest/v1/notification_log")) return json({}, 200);

    const q = url.searchParams;
    const eq = (k: string) => q.get(k)?.replace(/^eq\./, "");

    if (method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body.status === "claimed" && !claimedAllowed) {
        return json({ code: "23514", message: "violates check constraint" }, 400);
      }
      if (
        body.status === "claimed" &&
        rows.some((r) => r.status === "claimed" && r.dedup_key === body.dedup_key)
      ) {
        return json({ code: "23505", message: "duplicate key value" }, 409);
      }
      const row = {
        ...body,
        id: `row-${++seq}`,
        created_at: new Date().toISOString(),
      } as Row;
      rows.push(row);
      return json(wantsObject ? row : [row], 201);
    }

    if (method === "PATCH") {
      const patch = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const hit = rows.filter((r) => {
        if (eq("id") && r.id !== eq("id")) return false;
        if (eq("dedup_key") && r.dedup_key !== eq("dedup_key")) return false;
        if (eq("status") && r.status !== eq("status")) return false;
        const lt = q.get("created_at")?.replace(/^lt\./, "");
        if (lt && !(r.created_at < lt)) return false;
        return true;
      });
      // "claimed" -> anything else is always allowed; widening is not tested here
      hit.forEach((r) => Object.assign(r, patch));
      return new Response(null, { status: 204 });
    }

    // GET (the dedup lookup)
    const gte = q.get("created_at")?.replace(/^gte\./, "");
    const neqProvider = q.get("provider")?.replace(/^neq\./, "");
    const hit = rows.filter(
      (r) =>
        r.dedup_key === eq("dedup_key") &&
        (!eq("status") || r.status === eq("status")) &&
        (!neqProvider || r.provider !== neqProvider) &&
        (!gte || r.created_at >= gte),
    );
    if (wantsObject) {
      return hit.length
        ? json(hit[0])
        : json({ code: "PGRST116", message: "no rows" }, 406);
    }
    return json(hit);
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

const ARGS = {
  type: "onboarding_submitted" as const,
  tenantId: T,
  recipientEmail: "owner@example.com",
  data: { businessName: "Acme" },
  dedupKey: KEY,
  dedupWindowHours: 24,
  onlyProvider: "sendgrid" as const,
  claimDedup: true,
};

function quiet<R>(fn: () => Promise<R>): Promise<R> {
  const l = console.log;
  console.log = () => undefined;
  return fn().finally(() => (console.log = l));
}

// ---------------------------------------------------------------------------
// Finding 3: atomic claim
// ---------------------------------------------------------------------------

test("two concurrent submits: exactly one email, the loser skips quietly", async () => {
  sendgridDelayMs = 30; // keep both calls in flight together
  const [a, b] = await quiet(() =>
    Promise.all([sendTenantNotification(ARGS), sendTenantNotification(ARGS)]),
  );
  assert.equal(sendgridCalls, 1, "only one send");
  const winner = [a, b].find((r) => r.sent)!;
  const loser = [a, b].find((r) => !r.sent)!;
  assert.ok(winner && loser);
  assert.equal(loser.skipped, true);
  assert.equal(loser.claimLost, true);
  assert.equal(loser.error, undefined, "the loser never errors");
  // one row, finalized as sent via sendgrid, no claim left open
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "sent");
  assert.equal(rows[0].provider, "sendgrid");
  assert.equal(rows[0].dedup_key, KEY);
  assert.ok(!rows.some((r) => r.status === "claimed"));
});

test("a failed send releases the claim, so a retry can send", async () => {
  sendgridStatus = 403;
  const first = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(first.sent, false);
  assert.match(first.error ?? "", /403/);
  assert.equal(rows[0].status, "failed");

  sendgridStatus = 202;
  const retry = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(retry.sent, true);
  assert.equal(sendgridCalls, 2);
  assert.equal(rows.filter((r) => r.status === "sent").length, 1);
});

test("a fresh claim held by another call blocks the send", async () => {
  rows.push({
    id: "held",
    status: "claimed",
    dedup_key: KEY,
    provider: "none",
    created_at: new Date(Date.now() - 60_000).toISOString(),
  });
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.claimLost, true);
  assert.equal(r.sent, false);
  assert.equal(sendgridCalls, 0);
});

test("a stale claim (crashed caller) is released and the send goes ahead", async () => {
  rows.push({
    id: "stale",
    status: "claimed",
    dedup_key: KEY,
    provider: "none",
    created_at: new Date(Date.now() - 11 * 60_000).toISOString(),
  });
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.sent, true);
  assert.equal(sendgridCalls, 1);
  assert.equal(rows.find((x) => x.id === "stale")!.status, "failed");
});

test("claim unavailable (index/CHECK not applied): sends unclaimed, as before", async () => {
  claimedAllowed = false;
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => void errors.push(a.join(" "));
  let r;
  try {
    r = await quiet(() => sendTenantNotification(ARGS));
  } finally {
    console.error = realError;
  }
  assert.equal(r.sent, true);
  assert.equal(sendgridCalls, 1);
  assert.ok(errors.some((e) => /dedup claim unavailable/.test(e)));
  assert.equal(rows.filter((x) => x.status === "sent").length, 1);
});

// ---------------------------------------------------------------------------
// Finding 4: log-only rows do not count as delivered
// ---------------------------------------------------------------------------

test("a prior log-only 'sent' row does not suppress the real send", async () => {
  rows.push({
    id: "lo",
    status: "sent",
    dedup_key: KEY,
    provider: "log_only",
    created_at: new Date().toISOString(),
  });
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.sent, true);
  assert.equal(r.provider, "sendgrid");
  assert.equal(sendgridCalls, 1);
});

test("a prior real 'sent' row within the window skips the send (and is not a lost claim)", async () => {
  rows.push({
    id: "real",
    status: "sent",
    dedup_key: KEY,
    provider: "sendgrid",
    created_at: new Date().toISOString(),
  });
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.sent, false);
  assert.equal(r.skipped, true);
  assert.equal(r.claimLost, undefined);
  assert.equal(sendgridCalls, 0);
});

test("submit action: a lost claim or log-only send is not reported as delivered", () => {
  const src = readFileSync("lib/waas/actions/onboarding/steps-final.ts", "utf8");
  assert.ok(/result\.provider !== "log_only"/.test(src));
  assert.ok(/!result\.claimLost/.test(src));
  assert.ok(/claimDedup: true/.test(src));
  assert.ok(/onlyProvider: "sendgrid"/.test(src));
});

// ---------------------------------------------------------------------------
// Finding 2: SendGrid is pinned
// ---------------------------------------------------------------------------

test("with both keys set, onlyProvider sendgrid still sends through SendGrid", async () => {
  process.env.RESEND_API_KEY = "re_test";
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.provider, "sendgrid");
  assert.equal(sendgridCalls, 1);
  assert.equal(resendCalls, 0);
  assert.equal(rows[0].provider, "sendgrid");
});

test("without onlyProvider the old order is unchanged (Resend first)", async () => {
  process.env.RESEND_API_KEY = "re_test";
  const r = await quiet(() =>
    sendTenantNotification({ ...ARGS, onlyProvider: undefined, claimDedup: false }),
  );
  assert.equal(r.provider, "resend");
  assert.equal(resendCalls, 1);
});

test("onlyProvider sendgrid with only a Resend key sends nothing", async () => {
  delete process.env.SENDGRID_API_KEY;
  process.env.RESEND_API_KEY = "re_test";
  const r = await quiet(() => sendTenantNotification(ARGS));
  assert.equal(r.provider, "log_only");
  assert.equal(resendCalls, 0);
  assert.equal(sendgridCalls, 0);
});

// ---------------------------------------------------------------------------
// Finding 5: subject sanitising
// ---------------------------------------------------------------------------

test("business name CR/LF and control characters never reach the subject", () => {
  const { subject } = renderEmailTemplate("onboarding_submitted", {
    businessName: "Acme\r\nBcc: evil@example.com\u2028\u0000 Plumbing",
  });
  assert.ok(!/[\r\n\u2028\u2029\u0000]/.test(subject), JSON.stringify(subject));
  assert.match(subject, /^We received your answers for Acme Bcc: evil@example\.com Plumbing$/);
});

test("an empty or whitespace-only business name falls back to a neutral subject", () => {
  assert.equal(
    renderEmailTemplate("onboarding_submitted", { businessName: "\r\n  " }).subject,
    "We received your answers for your website",
  );
});

// ---------------------------------------------------------------------------
// Finding 1: no dead-link email
// ---------------------------------------------------------------------------

test("site_ready_for_review is skipped when there is no portal URL", () => {
  const src = readFileSync("lib/waas/actions/admin/lifecycle.ts", "utf8");
  assert.ok(/const portalUrl = getPortalUrl\(reviewToken\);\s*if \(!portalUrl\)/.test(src));
  assert.ok(!/reviewUrl: getPortalUrl\(reviewToken\) \?\? undefined/.test(src));
});

// ---------------------------------------------------------------------------
// Finding 6: acceptance check returns violations per tenant
// ---------------------------------------------------------------------------

test("acceptance SQL is per-tenant and returns violations", () => {
  const sql = readFileSync("docs/engineering/checks/waas_submit_email_check.sql", "utf8");
  assert.ok(/group by t\.id/.test(sql));
  assert.ok(/having count\(n\.id\) <> 1/.test(sql));
  assert.ok(/no_sendgrid_sent_row/.test(sql) && /duplicate_sendgrid_sent_rows/.test(sql));
});
