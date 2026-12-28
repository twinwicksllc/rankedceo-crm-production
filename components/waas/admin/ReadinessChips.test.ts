import { test } from "node:test";
import assert from "node:assert/strict";
import { getTenantReadiness } from "./ReadinessChips";

const paidCheck = (extra: Record<string, unknown>) =>
  getTenantReadiness({ onboarding_step: 0, ...extra } as unknown as Parameters<
    typeof getTenantReadiness
  >[0]).find((c) => c.key === "payment");

test("Paid passes for a launch-paid tenant with no subscription", () => {
  const check = paidCheck({
    launch_paid_at: "2026-12-27T15:00:00Z",
    stripe_subscription_id: null,
  });
  assert.equal(check?.status, "ready");
});

test("Paid fails when the launch fee is unpaid", () => {
  const check = paidCheck({ launch_paid_at: null, stripe_subscription_id: null });
  assert.equal(check?.status, "missing");
});

test("Paid still passes on a subscription alone (unchanged behaviour)", () => {
  const check = paidCheck({ launch_paid_at: null, stripe_subscription_id: "sub_1" });
  assert.equal(check?.status, "ready");
});
