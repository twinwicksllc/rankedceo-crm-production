import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { signOnboardingProof } from "@/lib/waas/onboarding-proof";
import { saveOnboardingStepTemplate } from "./steps-final";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

beforeEach(() => {
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://waas.supabase.test";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  delete process.env.ONBOARDING_PROOF_SECRET;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) {
    if (!(k in savedEnv)) delete process.env[k];
  }
  Object.assign(process.env, savedEnv);
});

test("saveOnboardingStepTemplate rejects unregistered template slugs without writing to DB", async () => {
  let fetchCalled = false;
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response(JSON.stringify({ id: TENANT_ID }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;

  const proof = signOnboardingProof(TENANT_ID)!;
  for (const invalidSlug of ["default", "not-a-real-template", "", "   "]) {
    const res = await saveOnboardingStepTemplate(
      TENANT_ID,
      { selected_template_slug: invalidSlug } as never,
      proof,
    );
    assert.equal(res.success, false, `slug "${invalidSlug}" must be rejected`);
    assert.match(res.error ?? "", /valid template/i);
  }
  assert.equal(fetchCalled, false, "no DB call should run for invalid slugs");
});

test("saveOnboardingStepTemplate fails without overwriting brand_config when tenant snapshot cannot be read", async () => {
  const requests: Array<{ url: string; method: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    requests.push({ url, method });
    // Simulate PostgREST error on the tenant snapshot read
    return new Response(
      JSON.stringify({ message: "JSON object requested, multiple (or no) rows returned" }),
      { status: 406, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const proof = signOnboardingProof(TENANT_ID)!;
  const res = await saveOnboardingStepTemplate(
    TENANT_ID,
    { selected_template_slug: "emergency" } as never,
    proof,
  );

  assert.equal(res.success, false);
  assert.ok(
    requests.every((r) => r.method === "GET"),
    "must not issue PATCH/POST update to erase brand_config when snapshot read fails",
  );
});
