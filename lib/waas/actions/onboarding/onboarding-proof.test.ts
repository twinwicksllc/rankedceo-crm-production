import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  signOnboardingProof,
  verifyOnboardingProof,
} from "@/lib/waas/onboarding-proof";
import {
  saveOnboardingStep1,
  saveOnboardingStep2,
  saveOnboardingStep3,
} from "./steps-1-3";
import {
  saveOnboardingStep4,
  saveOnboardingStepTemplate,
  getLogoUploadPath,
} from "./steps-final";
import { ONBOARDING_SESSION_ERROR } from "./_shared";
import { getClientReviewSession } from "@/lib/waas/actions/admin/client-review";

const A = "11111111-1111-1111-1111-111111111111";
const B = "22222222-2222-2222-2222-222222222222";

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };
let urls: string[] = [];

beforeEach(() => {
  urls = [];
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://waas.supabase.test";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  delete process.env.ONBOARDING_PROOF_SECRET;
  // Every request: record it, answer with a single row {id: A}.
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(typeof input === "string" ? input : input.toString());
    return new Response(JSON.stringify({ id: A }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) if (!(k in savedEnv)) delete process.env[k];
  Object.assign(process.env, savedEnv);
});

const STEP1 = {
  legal_name: "Acme Plumbing",
  physical_address: "1 Main St",
  city: "Austin",
  state: "TX",
  zip: "78701",
  primary_trade: "plumbing",
};
// Abuse-guard signals a real browser sends: empty honeypot, form shown a while ago.
const HUMAN = { website: "", shownAt: Date.now() - 60_000 };
const STEP4 = {
  calendly_url: "",
  financing_enabled: false,
  usp: "We show up on time",
};

// ---------------------------------------------------------------------------
// The proof itself
// ---------------------------------------------------------------------------

test("proof: valid only for the tenant it was issued for", () => {
  const p = signOnboardingProof(A);
  assert.ok(p && p.length === 64);
  assert.equal(verifyOnboardingProof(A, p), true);
  assert.equal(verifyOnboardingProof(B, p), false, "not valid for another tenant");
  assert.equal(verifyOnboardingProof(A, "x" + p!.slice(1)), false);
  assert.equal(verifyOnboardingProof(A, p!.slice(0, 10)), false);
  assert.equal(verifyOnboardingProof(A, ""), false);
  assert.equal(verifyOnboardingProof(A, null), false);
  assert.equal(verifyOnboardingProof(A, undefined), false);
});

test("proof: a different secret yields a different proof; no secret yields none", () => {
  const p1 = signOnboardingProof(A);
  process.env.ONBOARDING_PROOF_SECRET = "another-secret";
  const p2 = signOnboardingProof(A);
  assert.notEqual(p1, p2);
  assert.equal(verifyOnboardingProof(A, p1), false);
  delete process.env.ONBOARDING_PROOF_SECRET;
  delete process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  assert.equal(signOnboardingProof(A), null);
  assert.equal(verifyOnboardingProof(A, p1), false);
});

// ---------------------------------------------------------------------------
// (b) A caller holding only a foreign tenant ID gets nothing
// ---------------------------------------------------------------------------

test("step 4: a bare tenant ID (no proof) is refused before any database access", async () => {
  const r = await saveOnboardingStep4(B, STEP4, "standard");
  assert.equal(r.success, false);
  assert.equal(r.error, ONBOARDING_SESSION_ERROR);
  assert.equal(r.data, undefined);
  assert.equal(urls.length, 0, "no database call was made");
});

test("step 4: a proof issued for a different tenant is refused", async () => {
  const proofForA = signOnboardingProof(A)!;
  const r = await saveOnboardingStep4(B, STEP4, "standard", proofForA);
  assert.equal(r.success, false);
  assert.equal(r.error, ONBOARDING_SESSION_ERROR);
  assert.equal(urls.length, 0);
});

test("step 1 update path: a bare tenant ID can neither edit the tenant nor get a proof", async () => {
  const r = await saveOnboardingStep1(B, STEP1, null, "x@example.com");
  assert.equal(r.success, false);
  assert.equal(r.error, ONBOARDING_SESSION_ERROR);
  assert.equal(r.data, undefined);
  assert.equal(urls.length, 0);
  const r2 = await saveOnboardingStep1(B, STEP1, null, "x@example.com", signOnboardingProof(A));
  assert.equal(r2.success, false);
  assert.equal(urls.length, 0);
});

// ---------------------------------------------------------------------------
// (a) The legitimate flow still goes through
// ---------------------------------------------------------------------------

test("legitimate flow: step 1 creates the tenant and issues a proof; step 4 accepts it", async () => {
  const s1 = await saveOnboardingStep1(null, STEP1, null, "owner@example.com", null, HUMAN);
  assert.equal(s1.success, true, s1.error);
  assert.equal(s1.data?.tenantId, A);
  const proof = s1.data?.onboardingProof;
  assert.ok(proof);
  assert.equal(verifyOnboardingProof(A, proof), true);

  // Re-running step 1 (Back, then Next) with the proof still works.
  const again = await saveOnboardingStep1(A, STEP1, null, "owner@example.com", proof);
  assert.equal(again.success, true, again.error);
  assert.equal(again.data?.onboardingProof, proof);

  urls.length = 0;
  const s4 = await saveOnboardingStep4(A, STEP4, "standard", proof);
  assert.notEqual(s4.error, ONBOARDING_SESSION_ERROR, "gate passed");
  assert.ok(urls.length > 0, "step 4 proceeded to the database");
});

// ---------------------------------------------------------------------------
// Finding 1: a tenant UUID never yields a session or a token
// ---------------------------------------------------------------------------

test("getClientReviewSession: a tenant ID is not a review key", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    urls.push(typeof input === "string" ? input : input.toString());
    // maybeSingle with no match: PostgREST answers an empty result
    return new Response("null", {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  const r = await getClientReviewSession(A);
  assert.equal(r.success, false);
  assert.equal(r.data, undefined);
  assert.ok(
    urls.every((u) => !u.includes("tenant_id=eq.")),
    "no lookup by tenant_id",
  );
  assert.ok(urls.length > 0 && urls.every((u) => u.includes("client_review_token=eq.")));
});

test("client-review.ts has no tenant-ID fallback and never mints tokens", () => {
  const src = readFileSync("lib/waas/actions/admin/client-review.ts", "utf8");
  assert.ok(!/tenantId = reviewToken/.test(src));
  assert.ok(!/tenantId = reviewKey/.test(src));
  assert.ok(!/\?\? reviewKey/.test(src));
  assert.ok(!/return reviewKey/.test(src));
  assert.ok(!/ensureClientReviewToken/.test(src));
});

test("onboarding-flow passes the proof through steps 1 and 4", () => {
  const src = readFileSync("app/get-started/onboarding-flow.tsx", "utf8");
  assert.ok(/setOnboardingProof\(result\.data\.onboardingProof\)/.test(src));
  assert.ok(
    /buildOnboardingStep5Payload\(\s*data,\s*step1Form\.getValues\("business_hours"\),?\s*\)/.test(
      src,
    ),
  );
  assert.ok(
    /saveOnboardingStep4\(\s*tenantId,\s*submitPayload,\s*initialTier,\s*onboardingProof,\s*selectedTemplateSlug,?\s*\)/.test(
      src,
    ),
  );
});

// ---------------------------------------------------------------------------
// Finding 4: failure copy
// ---------------------------------------------------------------------------

test("token-failure copy says the submission did not complete and invites a retry", () => {
  for (const f of ["lib/waas/actions/onboarding/steps-final.ts", "app/get-started/onboarding-flow.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.ok(!/answers are saved/i.test(src), `${f}: still claims answers are saved`);
    assert.ok(/did not go through and your answers were not saved/.test(src), f);
    assert.ok(/try submitting again/i.test(src), f);
  }
});

// ---------------------------------------------------------------------------
// Steps 2, 3, template and logo path: same gate
// ---------------------------------------------------------------------------

type Call = (tenant: string, proof?: string | null) => Promise<{ success: boolean; error?: string; data?: unknown }>;
const STEP2 = { domains: [] } as never;
const calls: Record<string, Call> = {
  step2: (t, p) => saveOnboardingStep2(t, STEP2, p),
  step3: (t, p) => saveOnboardingStep3(t, "#111111", "#222222", "#333333", null, "Acme", p),
  template: (t, p) =>
    saveOnboardingStepTemplate(t, { selected_template_slug: "modern" } as never, p),
  logoPath: (t, p) => getLogoUploadPath(t, "logo.png", p),
};

for (const [name, call] of Object.entries(calls)) {
  test(`${name}: a bare foreign tenant ID is refused with no database access`, async () => {
    const r = await call(B);
    assert.equal(r.success, false);
    assert.equal(r.error, ONBOARDING_SESSION_ERROR);
    assert.equal(r.data, undefined);
    assert.equal(urls.length, 0);
  });

  test(`${name}: another tenant's proof is refused with no database access`, async () => {
    const r = await call(B, signOnboardingProof(A));
    assert.equal(r.success, false);
    assert.equal(r.error, ONBOARDING_SESSION_ERROR);
    assert.equal(urls.length, 0);
  });

  test(`${name}: the tenant's own proof passes the gate`, async () => {
    const r = await call(A, signOnboardingProof(A));
    assert.notEqual(r.error, ONBOARDING_SESSION_ERROR);
    assert.ok(urls.length > 0, "proceeded to the database");
  });
}

test("legitimate flow: step 1, 2, 3, template and 4 all complete the gate with one proof", async () => {
  const s1 = await saveOnboardingStep1(null, STEP1, null, "owner@example.com", null, HUMAN);
  const proof = s1.data!.onboardingProof;
  for (const [name, call] of Object.entries(calls)) {
    const r = await call(A, proof);
    assert.notEqual(r.error, ONBOARDING_SESSION_ERROR, `${name} refused a valid proof`);
  }
  const s4 = await saveOnboardingStep4(A, STEP4, "standard", proof);
  assert.notEqual(s4.error, ONBOARDING_SESSION_ERROR);
});

test("every onboarding action that takes a tenant ID is gated (guards future additions)", () => {
  const files = [
    "lib/waas/actions/onboarding/steps-1-3.ts",
    "lib/waas/actions/onboarding/steps-final.ts",
  ];
  const ungated: string[] = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    const re = /export async function (\w+)\(\s*tenantId: string( \| null)?,[\s\S]*?\{\n  try \{\n([\s\S]{0,400})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      if (!/verifyOnboardingProof\(tenantId, onboardingProof\)/.test(m[3])) ungated.push(`${f}:${m[1]}`);
    }
  }
  assert.deepEqual(ungated, []);
});

test("onboarding-flow passes the proof to every tenant-scoped call", () => {
  const src = readFileSync("app/get-started/onboarding-flow.tsx", "utf8");
  assert.ok(/saveOnboardingStep2\(tenantId, \{ domains \}, onboardingProof\)/.test(src));
  assert.ok(/businessName,\n      onboardingProof,\n    \)/.test(src), "step 3");
  assert.ok(/saveOnboardingStepTemplate\(\s*tenantId,[\s\S]*?onboardingProof,\s*\)/.test(src), "template");
});

test("guard: a direct call with no form signals creates nothing and gets an unusable proof", async () => {
  const s1 = await saveOnboardingStep1(null, STEP1, null, "bot@example.com");
  assert.equal(s1.success, true, "fake success so a bot learns nothing");
  assert.equal(verifyOnboardingProof(s1.data!.tenantId, s1.data!.onboardingProof), false);
  assert.equal(urls.length, 0, "no database request was made");
});

test("guard: a filled honeypot gets the same fake success", async () => {
  const s1 = await saveOnboardingStep1(null, STEP1, null, "bot@example.com", null, {
    website: "http://spam.example",
    shownAt: Date.now() - 60_000,
  });
  assert.equal(s1.success, true);
  assert.equal(verifyOnboardingProof(s1.data!.tenantId, s1.data!.onboardingProof), false);
});
