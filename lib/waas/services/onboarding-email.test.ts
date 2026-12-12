import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderEmailTemplate } from "./email-templates";
import { sendTenantNotification } from "./notifications";
import { getTenantPortalUrl } from "./portal-link";
import type { SupabaseClient } from "@supabase/supabase-js";

const TOKEN = "0123456789abcdef0123456789abcdef";
const PORTAL = `https://waas.rankedceo.com/edit/${TOKEN}`;

// ---------------------------------------------------------------------------
// Template
// ---------------------------------------------------------------------------

test("onboarding_submitted template: portal link, timeline, escaped business name", () => {
  const { subject, html } = renderEmailTemplate("onboarding_submitted", {
    businessName: `Acme <script>alert(1)</script> & Sons`,
    planLabel: "Standard",
    clientPortalUrl: PORTAL,
  });
  assert.match(subject, /received your answers/i);
  assert.ok(html.includes(`href="${PORTAL}"`));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  // Free-build copy: a starter build, no review wait and no time promises.
  assert.match(html, /free starter build/i);
  assert.doesNotMatch(html, /Within (1|24|48) /);
});

test("onboarding_submitted template: no dead link when the portal URL is missing", () => {
  const { html } = renderEmailTemplate("onboarding_submitted", {
    businessName: "Acme",
  });
  assert.ok(!html.includes('href="#"'));
  assert.match(html, /portal link is shown on the confirmation page/i);
  assert.doesNotMatch(html, /We'll email your personal portal link/i);
});

// ---------------------------------------------------------------------------
// Send path: real sendTenantNotification with fetch stubbed
// (covers SendGrid + the notification_log insert)
// ---------------------------------------------------------------------------

type Call = { url: string; method: string; body: string };
const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };
let calls: Call[] = [];
let sendgridResponse: () => Response;
let logInsertResponse: () => Response;
let dedupRows: unknown[] = [];

beforeEach(() => {
  calls = [];
  dedupRows = [];
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://waas.supabase.test";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "service-role-test";
  process.env.SENDGRID_API_KEY = "SG.test";
  process.env.SENDGRID_FROM_EMAIL = "noreply@rankedceo.com";
  delete process.env.RESEND_API_KEY;
  sendgridResponse = () =>
    new Response(null, { status: 202, headers: { "X-Message-Id": "sg-msg-1" } });
  logInsertResponse = () => new Response(null, { status: 201 });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    calls.push({ url, method, body: String(init?.body ?? "") });
    if (url.startsWith("https://api.sendgrid.com/")) return sendgridResponse();
    if (url.includes("/rest/v1/notification_log")) {
      if (method === "POST") return logInsertResponse();
      return new Response(JSON.stringify(dedupRows[0] ?? null), {
        status: dedupRows.length ? 200 : 406,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

const ARGS = {
  type: "onboarding_submitted" as const,
  tenantId: "11111111-1111-1111-1111-111111111111",
  recipientEmail: "owner@example.com",
  data: { businessName: "Acme", clientPortalUrl: PORTAL },
  dedupKey: "onboarding_submitted:11111111-1111-1111-1111-111111111111",
};

test("send: SendGrid is used and a notification_log row with provider sendgrid is written", async () => {
  const result = await sendTenantNotification(ARGS);
  assert.equal(result.sent, true);
  assert.equal(result.provider, "sendgrid");
  assert.equal(result.messageId, "sg-msg-1");

  const sg = calls.find((c) => c.url.startsWith("https://api.sendgrid.com/"));
  assert.ok(sg, "SendGrid was called");
  const sgBody = JSON.parse(sg.body);
  assert.equal(sgBody.personalizations[0].to[0].email, "owner@example.com");
  assert.ok(sgBody.content[0].value.includes(PORTAL));
  assert.ok(!calls.some((c) => c.url.includes("resend.com")));

  const insert = calls.find(
    (c) => c.url.includes("/rest/v1/notification_log") && c.method === "POST",
  );
  assert.ok(insert, "notification_log insert happened");
  const row = JSON.parse(insert.body);
  assert.equal(row.provider, "sendgrid");
  assert.equal(row.status, "sent");
  assert.equal(row.notification_type, "onboarding_submitted");
  assert.equal(row.provider_message_id, "sg-msg-1");
  assert.equal(row.tenant_id, ARGS.tenantId);
  assert.equal(row.recipient_email, "owner@example.com");
  assert.equal(row.dedup_key, ARGS.dedupKey);
});

test("send: a SendGrid failure is logged as failed with the error", async () => {
  sendgridResponse = () => new Response("sender not verified", { status: 403 });
  const result = await sendTenantNotification(ARGS);
  assert.equal(result.sent, false);
  assert.match(result.error ?? "", /403/);
  const insert = calls.find(
    (c) => c.url.includes("/rest/v1/notification_log") && c.method === "POST",
  );
  assert.ok(insert);
  const row = JSON.parse(insert.body);
  assert.equal(row.status, "failed");
  assert.equal(row.provider, "sendgrid");
  assert.match(row.error_message, /403/);
});

test("send: a failing notification_log insert is reported, not swallowed", async () => {
  logInsertResponse = () =>
    new Response(JSON.stringify({ message: "relation does not exist" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => void errors.push(a.join(" "));
  try {
    const result = await sendTenantNotification(ARGS);
    assert.equal(result.sent, true); // the email still went out
  } finally {
    console.error = realError;
  }
  assert.ok(errors.some((e) => /notification_log insert failed/.test(e)));
});

test("send: with no provider key nothing is sent (provider log_only)", async () => {
  delete process.env.SENDGRID_API_KEY;
  const result = await sendTenantNotification(ARGS);
  assert.equal(result.provider, "log_only");
  assert.ok(!calls.some((c) => c.url.startsWith("https://api.sendgrid.com/")));
});

// ---------------------------------------------------------------------------
// Portal links in other mail
// ---------------------------------------------------------------------------

function fakeConfigClient(token: string | null, fail = false): SupabaseClient {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => {
            if (fail) throw new Error("boom");
            return { data: { client_review_token: token } };
          },
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

test("getTenantPortalUrl: tokened waas URL, with tab", async () => {
  assert.equal(await getTenantPortalUrl("t", fakeConfigClient(TOKEN)), PORTAL);
  assert.equal(
    await getTenantPortalUrl("t", fakeConfigClient(TOKEN), "billing"),
    `${PORTAL}?tab=billing`,
  );
});

test("getTenantPortalUrl: falls back to the bare waas host, never a 404 path", async () => {
  const base = "https://waas.rankedceo.com";
  assert.equal(await getTenantPortalUrl("t", fakeConfigClient(null)), base);
  assert.equal(await getTenantPortalUrl("t", fakeConfigClient("not-a-token")), base);
  assert.equal(await getTenantPortalUrl("t", fakeConfigClient(TOKEN, true)), base);
});

test("no mailer builds a crm-host or bare /edit portal link", () => {
  const files = [
    "app/api/waas/webhooks/stripe/route.ts",
    "lib/waas/services/generate-initial-site/index.ts",
    "lib/waas/actions/admin/lifecycle.ts",
    "lib/waas/actions/onboarding/steps-final.ts",
  ];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/NEXT_PUBLIC_APP_URL[^\n]*\/edit/.test(src), `${f}: APP_URL /edit link`);
    assert.ok(!/NEXT_PUBLIC_SITE_URL/.test(src), `${f}: SITE_URL link`);
    assert.ok(!/app\.rankedceo\.com|crm\.rankedceo\.com/.test(src), `${f}: crm/app host`);
  }
});

test("submit action awaits the confirmation email and never fails the submit on it", () => {
  const src = readFileSync("lib/waas/actions/onboarding/steps-final.ts", "utf8");
  assert.ok(/await sendTenantNotification\(/.test(src));
  assert.ok(src.indexOf("onboarding_submitted") > src.indexOf("after(async"));
  assert.ok(/emailSent/.test(src) && /emailRecipient/.test(src));
});
