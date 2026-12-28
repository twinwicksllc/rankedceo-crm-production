import { test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";

// Mocks at the module boundary. The fake client returns only the selected
// columns, so dropping launch_paid_at from the query fails these tests.
let tenantRow: Record<string, unknown> = {};
let selects: string[] = [];
// Error returned by any select that includes launch_paid_at.
let launchColumnError: { code: string; message: string } | null = null;
const fakeSupabase = {
  createClient: () => ({
    from: () => ({
      select: (cols: string) => ({
        eq: () => ({
          single: async () => {
            selects.push(cols);
            if (launchColumnError && cols.includes("launch_paid_at")) {
              return { data: null, error: launchColumnError };
            }
            return {
              data: Object.fromEntries(
                cols.split(",").map((c) => [c.trim(), tenantRow[c.trim()] ?? null]),
              ),
              error: null,
            };
          },
        }),
      }),
    }),
  }),
};
const mocks: Record<string, unknown> = {
  "@supabase/supabase-js": fakeSupabase,
  "next/cache": { revalidatePath: () => {} },
  stripe: { default: class {} },
  "@/lib/waas/client-edit/edit-session": {},
  "@/lib/waas/portal-url": {},
  "@/lib/waas/launch": {},
  "@/lib/waas/launch-checkout": {},
  "./admin/_guard": {},
};
const loader = Module as unknown as { _load: (...a: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = function (this: unknown, ...args: unknown[]) {
  const request = args[0] as string;
  return request in mocks ? mocks[request] : realLoad.apply(this, args);
};
process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "http://supabase.test";
process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "test-key";

const billing = () => import("./billing");

test("launch-paid tenant exposes the launch payment record", async () => {
  tenantRow = { package_tier: "hosting", launch_paid_at: "2026-12-27T15:00:00Z" };
  const res = await (await billing()).getTenantBillingStatus("t1");
  assert.equal(res.success, true);
  assert.deepEqual(res.data?.launchPayment, { paidAt: "2026-12-27T15:00:00Z" });
  // The one-time fee is not a subscription.
  assert.equal(res.data?.hasActiveSubscription, false);
});

test("tenant without launch_paid_at has no launch payment record", async () => {
  tenantRow = { package_tier: "hosting" };
  const res = await (await billing()).getTenantBillingStatus("t2");
  assert.equal(res.success, true);
  assert.equal(res.data?.launchPayment, null);
});

test("missing launch_paid_at column: retries without it", async (t) => {
  launchColumnError = {
    code: "42703",
    message: "column tenants.launch_paid_at does not exist",
  };
  t.after(() => (launchColumnError = null));
  selects = [];
  tenantRow = {
    package_tier: "standard",
    plan_interval: "month",
    stripe_customer_id: "cus",
    stripe_subscription_id: "sub",
  };
  const res = await (await billing()).getTenantBillingStatus("t3");
  assert.equal(res.success, true);
  assert.equal(res.data?.packageTier, "standard");
  assert.equal(res.data?.planInterval, "month");
  assert.equal(res.data?.stripeCustomerId, "cus");
  assert.equal(res.data?.stripeSubscriptionId, "sub");
  assert.equal(res.data?.hasActiveSubscription, true);
  assert.equal(res.data?.launchPayment, null);
  assert.equal(selects.length, 2);
  assert.ok(!selects[1].includes("launch_paid_at"));
});

for (const [name, error] of [
  ["another missing column", { code: "42703", message: "column tenants.plan_interval does not exist" }],
  ["a different error naming the column", { code: "42501", message: "permission denied for column launch_paid_at" }],
] as const) {
  test(`no retry on ${name}`, async (t) => {
    launchColumnError = error;
    t.after(() => (launchColumnError = null));
    selects = [];
    tenantRow = { package_tier: "hosting" };
    const res = await (await billing()).getTenantBillingStatus("t4");
    assert.equal(res.success, false);
    assert.equal(selects.length, 1);
  });
}
