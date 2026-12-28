import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { signOnboardingProof } from "@/lib/waas/onboarding-proof";
import { saveOnboardingStepTemplate } from "./steps-final";
import {
  mergeStep1BrandConfigOnUpdate,
  resolveTaglineWithUspFallback,
} from "./_shared";
import { isSameBusinessAsAudit } from "./audit-prefill-helpers";
import { extractAuditDataForPreFill } from "./audit";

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

test("resolveTaglineWithUspFallback backfills missing tagline from Step 5 USP without overwriting Step 1 tagline", () => {
  assert.equal(
    resolveTaglineWithUspFallback(null, "24/7 licensed Chicago plumbing"),
    "24/7 licensed Chicago plumbing",
  );
  assert.equal(
    resolveTaglineWithUspFallback("   ", "  24/7 licensed Chicago plumbing  "),
    "24/7 licensed Chicago plumbing",
  );
  assert.equal(
    resolveTaglineWithUspFallback("Trusted Since 1998", "24/7 licensed Chicago plumbing"),
    "Trusted Since 1998",
  );
  assert.equal(resolveTaglineWithUspFallback(null, "   "), null);
});

test("mergeStep1BrandConfigOnUpdate preserves domain wishlist, brand colors, logo, template, and onboarding meta", () => {
  const prior = {
    _onboarding_meta: { ip_hash: "abc123" },
    domain_wishlist: [
      { domain_name: "walkthroughverifyplumbing", extension: ".com", priority: 1 },
    ],
    logo_url: "https://example.com/logo.png",
    colors: { primary: "#FF0000", secondary: "#00FF00" },
    selected_template_slug: "emergency",
    selected_template_at: "2026-12-28T00:00:00Z",
    audit_enhancements_stale: "should-not-carry",
  };
  const next = {
    business_name: "Walkthrough Verify Plumbing LLC",
    colors: { primary: "#2563EB", secondary: "#1E40AF" },
    contact: { city: "Chicago", state: "IL", zip: "60601" },
  };

  const merged = mergeStep1BrandConfigOnUpdate(prior, next, "_onboarding_meta");
  assert.equal(merged.business_name, "Walkthrough Verify Plumbing LLC");
  assert.deepEqual(merged.contact, { city: "Chicago", state: "IL", zip: "60601" });
  assert.deepEqual(merged._onboarding_meta, { ip_hash: "abc123" });
  assert.deepEqual(merged.domain_wishlist, prior.domain_wishlist);
  assert.equal(merged.logo_url, "https://example.com/logo.png");
  assert.deepEqual(merged.colors, prior.colors);
  assert.equal(merged.selected_template_slug, "emergency");
  assert.equal(merged.selected_template_at, "2026-12-28T00:00:00Z");
  assert.equal("audit_enhancements_stale" in merged, false);
});

test("extractAuditDataForPreFill blocks enhancements on mismatched business while reporting audit_found for provenance", async () => {
  assert.equal(
    isSameBusinessAsAudit("Walkthrough Verify Plumbing LLC", {
      auditedName: "Twin Wicks Digital Solutions",
      targetUrl: "https://twinwicks.com",
      location: "Chicago, IL",
    }),
    false,
  );
  assert.equal(
    isSameBusinessAsAudit("Twin Wicks Digital Solutions LLC", {
      auditedName: "Twin Wicks Digital Solutions",
      targetUrl: "https://twinwicks.com",
      location: "Chicago, IL",
    }),
    true,
  );

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        requestor_company: "Twin Wicks Digital Solutions",
        target_url: "https://twinwicks.com",
        location_detected: "Chicago, IL",
        report_data: {
          rankings: [{ keyword: "digital agency chicago", position: 3 }],
          summary: {
            overall_score: 72,
            performance_score: 80,
            seo_score: 70,
            mobile_score: 75,
            accessibility_score: 85,
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  const mismatch = await extractAuditDataForPreFill(
    "6b95176a-7234-432f-b188-43ce746a8549",
    "Walkthrough Verify Plumbing LLC",
  );
  assert.equal(mismatch.audit_matched, false);
  assert.equal(mismatch.audit_found, true);
  assert.equal(mismatch.audit_enhancements, null);

  const match = await extractAuditDataForPreFill(
    "6b95176a-7234-432f-b188-43ce746a8549",
    "Twin Wicks Digital Solutions",
  );
  assert.equal(match.audit_matched, true);
  assert.equal(match.audit_found, true);
  assert.ok(match.audit_enhancements);
  assert.deepEqual(match.audit_enhancements.keywords_from_audit, [
    "digital agency chicago",
  ]);
});
