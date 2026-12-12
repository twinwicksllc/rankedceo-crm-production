import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ONBOARDING_LIMITS,
  checkOnboardingStart,
  checkOnboardingSubmit,
  hashOnboardingIp,
  readStoredIpHash,
} from "./onboarding-guard";
import { countTenants } from "../actions/onboarding/_guard";

const NOW = 1_000_000_000_000;
const ok = { ip: 0, email: 0, audit: 0 };

describe("checkOnboardingStart", () => {
  it("lets a normal visitor through", () => {
    assert.equal(
      checkOnboardingStart({ website: "", shownAt: NOW - 30_000, now: NOW, counts: ok }),
      "ok",
    );
  });
  it("treats a filled honeypot, an instant submit and a missing timestamp as a bot", () => {
    assert.equal(checkOnboardingStart({ website: "x", shownAt: NOW - 30_000, now: NOW, counts: ok }), "bot");
    assert.equal(checkOnboardingStart({ website: "", shownAt: NOW - 100, now: NOW, counts: ok }), "bot");
    assert.equal(checkOnboardingStart({ website: "", shownAt: null, now: NOW, counts: ok }), "bot");
  });
  it("rate limits at each cap", () => {
    const base = { website: "", shownAt: NOW - 30_000, now: NOW };
    assert.equal(checkOnboardingStart({ ...base, counts: { ...ok, ip: ONBOARDING_LIMITS.startPerIp } }), "rate_limited");
    assert.equal(checkOnboardingStart({ ...base, counts: { ...ok, email: ONBOARDING_LIMITS.startPerEmail } }), "rate_limited");
    assert.equal(checkOnboardingStart({ ...base, counts: { ...ok, audit: ONBOARDING_LIMITS.startPerAudit } }), "rate_limited");
    assert.equal(checkOnboardingStart({ ...base, counts: { ip: ONBOARDING_LIMITS.startPerIp - 1, email: 0, audit: 0 } }), "ok");
  });
});

describe("checkOnboardingSubmit", () => {
  it("caps completed submissions per IP and per email", () => {
    assert.equal(checkOnboardingSubmit({ ip: 0, email: 0 }), "ok");
    assert.equal(checkOnboardingSubmit({ ip: ONBOARDING_LIMITS.submitPerIp, email: 0 }), "rate_limited");
    assert.equal(checkOnboardingSubmit({ ip: 0, email: ONBOARDING_LIMITS.submitPerEmail }), "rate_limited");
  });
});

describe("ip hash helpers", () => {
  it("hashes deterministically, never stores the raw address, and returns null for unknown", () => {
    const h = hashOnboardingIp("203.0.113.9");
    assert.ok(h && h.length === 32 && !h.includes("203"));
    assert.equal(h, hashOnboardingIp("203.0.113.9"));
    assert.notEqual(h, hashOnboardingIp("203.0.113.10"));
    assert.equal(hashOnboardingIp(null), null);
  });
  it("reads the stored hash from brand_config", () => {
    assert.equal(readStoredIpHash({ onboarding_meta: { ip_hash: "abc" } }), "abc");
    assert.equal(readStoredIpHash({}), null);
    assert.equal(readStoredIpHash(null), null);
  });
});

// A fake of the query builder that records the filters countTenants applies.
function fakeSupabase(result: { count: number | null; error: { message: string } | null }) {
  const calls: Array<[string, unknown[]]> = [];
  const q: Record<string, unknown> = {};
  for (const m of ["eq", "neq", "gte", "ilike"]) {
    q[m] = (...a: unknown[]) => {
      calls.push([m, a]);
      return q;
    };
  }
  q.then = (resolve: (v: unknown) => unknown) => resolve(result);
  const client = { from: () => ({ select: () => q }) };
  return { client: client as never, calls };
}

describe("countTenants", () => {
  it("returns 0 without a query when the dimension is unknown", async () => {
    const { client, calls } = fakeSupabase({ count: 9, error: null });
    assert.equal(await countTenants(client, "ip", { ipHash: null }), 0);
    assert.equal(calls.length, 0);
  });
  it("counts per IP inside the window, completed only, excluding the tenant itself", async () => {
    const { client, calls } = fakeSupabase({ count: 4, error: null });
    const n = await countTenants(client, "ip", { ipHash: "h", completedOnly: true, excludeTenantId: "t1" });
    assert.equal(n, 4);
    const names = calls.map((c) => c[0]);
    assert.deepEqual(names, ["eq", "gte", "eq", "neq"]);
    assert.equal(calls[0][1][0], "brand_config->onboarding_meta->>ip_hash");
    // submit-time caps window on completion time, not creation time
    assert.equal(calls[1][1][0], "onboarding_completed_at");
  });
  it("step-1 caps window on created_at", async () => {
    const { client, calls } = fakeSupabase({ count: 1, error: null });
    await countTenants(client, "ip", { ipHash: "h" });
    assert.equal(calls[1][1][0], "created_at");
  });
  it("matches email case-insensitively with wildcards escaped, and audit without a window", async () => {
    const e = fakeSupabase({ count: 1, error: null });
    await countTenants(e.client, "email", { email: "a_b%@x.com" });
    assert.equal(e.calls[0][0], "ilike");
    assert.equal(e.calls[0][1][1], "a\\_b\\%@x.com");
    const a = fakeSupabase({ count: 1, error: null });
    await countTenants(a.client, "audit", { auditId: "aud" });
    assert.deepEqual(a.calls.map((c) => c[0]), ["eq"]);
  });
  it("fails open: a query error counts as 0", async () => {
    const { client } = fakeSupabase({ count: null, error: { message: "boom" } });
    assert.equal(await countTenants(client, "email", { email: "a@b.co" }), 0);
  });
});

describe("guard is wired", () => {
  const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");

  it("step 1 checks before it creates a tenant, and stores the IP hash", () => {
    const src = read("lib/waas/actions/onboarding/steps-1-3.ts");
    assert.ok(src.lastIndexOf("checkOnboardingStart(") < src.indexOf("insertTenantWithFallback(supabase"));
    assert.ok(src.includes("ONBOARDING_META_KEY"));
    assert.ok(src.includes("if (!tenantId) {"), "guard only on creation");
  });
  it("submit checks before the token is created and the tenant is marked complete", () => {
    const src = read("lib/waas/actions/onboarding/steps-final.ts");
    const guard = src.indexOf("checkOnboardingSubmit(");
    assert.ok(guard > 0);
    assert.ok(guard < src.indexOf("ensureClientReviewToken(tenantId)"));
  });
  it("the form renders the honeypot and passes the signals", () => {
    const src = read("app/get-started/onboarding-flow.tsx");
    assert.ok(src.includes('name="fax_number"'));
    assert.ok(src.includes("{ website: honeypot, shownAt }"));
  });
});
