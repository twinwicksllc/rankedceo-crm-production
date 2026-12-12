import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

// F2: free-build labeling and no unverified promises in the new flow.
describe("free starter build copy", () => {
  const home = read("app/edit/[reviewToken]/portal-home.tsx");
  const success = read("app/get-started/onboarding-success.tsx");
  const email = read("lib/waas/services/email-templates/onboarding.ts");
  const integrations = read("app/get-started/steps/step-integrations.tsx");
  const strip = read("app/edit/[reviewToken]/status-strip.tsx");

  it("the portal carries the exact starter-build label", () => {
    assert.match(
      home,
      /This is your free starter build \\u2014 our team polishes and launches it when you're ready\./,
    );
    assert.ok(home.includes("STARTER_BUILD_LABEL"));
  });

  it("no prospect-facing review wait or 1h/24h/48h promises remain in the flow", () => {
    for (const [name, src] of [["home", home], ["success", success], ["email", email], ["integrations", integrations]] as const) {
      assert.doesNotMatch(src, /Within 1 ?h(our)?\b/i, `${name}: Within 1 hour`);
      assert.doesNotMatch(src, /Within 24 ?h(ours)?\b/i, `${name}: Within 24 hours`);
      assert.doesNotMatch(src, /Within 48 ?h(ours)?\b/i, `${name}: Within 48 hours`);
      assert.doesNotMatch(src, /within 48 hours/i, `${name}: within 48 hours`);
      assert.doesNotMatch(src, /Pending [Rr]eview/, `${name}: Pending review`);
    }
    assert.doesNotMatch(strip, /Within 24 hrs/);
  });

  it("the success page never promises an email that was not sent", () => {
    assert.doesNotMatch(success, /on its way/i);
    assert.doesNotMatch(success, /email your link shortly/i);
    // The only email claims are inside emailSent branches.
    assert.match(success, /emailSent\s*\?/);
  });

  it("the confirmation email does not promise a follow-up email", () => {
    assert.doesNotMatch(email, /We'll email your personal portal link/);
  });
});

describe("funnel transitions are wired", () => {
  it("submit records onboarded after the tenant is marked pending_review", () => {
    const src = read("lib/waas/actions/onboarding/steps-final.ts");
    assert.ok(src.indexOf('status: "pending_review"') < src.indexOf('"onboarded"'));
  });
  it("the Tier 1 build records free_build_ready before any Tier 2 dispatch", () => {
    const src = read("lib/waas/services/generate-initial-site/index.ts");
    assert.ok(src.indexOf('"free_build_ready"') < src.indexOf("tier2Dispatched ="));
    assert.ok(src.indexOf("persistTier1Variant(tenantId, tier1)") < src.indexOf('"free_build_ready"'));
  });

  it("success page says the build is being prepared, not already prepared", () => {
    assert.match(read("app/get-started/onboarding-success.tsx"), /free starter build is being prepared/);
    assert.doesNotMatch(read("app/get-started/onboarding-success.tsx"), /starter build is prepared/);
  });

  it("step-1 update carries the stored onboarding meta over", () => {
    const steps = read("lib/waas/actions/onboarding/steps-1-3.ts");
    assert.match(steps, /keptMeta/);
    assert.match(steps, /\[ONBOARDING_META_KEY\]: keptMeta/);
  });
});
