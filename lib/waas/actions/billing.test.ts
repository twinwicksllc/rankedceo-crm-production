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
let checkoutSessionParams: Array<Record<string, unknown>> = [];
class FakeStripe {
  checkout = {
    sessions: {
      create: async (params: Record<string, unknown>) => {
        checkoutSessionParams.push(params);
        return { url: "https://checkout.stripe.com/c/pay/cs_test_123" };
      },
    },
  };
}
const fakeStripeModule = Object.assign(FakeStripe, {
  __esModule: true,
  default: FakeStripe,
});
const mocks: Record<string, unknown> = {
  "@supabase/supabase-js": fakeSupabase,
  "next/cache": { revalidatePath: () => {} },
  stripe: fakeStripeModule,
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
process.env.STRIPE_SECRET_KEY = "sk_test_fake";
process.env.WAAS_STRIPE_PRICE_STANDARD_YEARLY = "price_standard_yearly_test";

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

test("createCheckoutSession appends session_id with & when successUrl already has query params", async () => {
  checkoutSessionParams = [];
  tenantRow = {
    stripe_customer_id: "cus_123",
    brand_config: { business_name: "Acme HVAC" },
    slug: "acme-hvac",
  };
  const successUrl =
    "https://portal.rankedceo.com/edit/tok-123?tab=billing&checkout=success";
  const cancelUrl = "https://portal.rankedceo.com/edit/tok-123?tab=billing";

  const res = await (await billing()).createCheckoutSession({
    tenantId: "t5",
    packageTier: "standard",
    interval: "year",
    successUrl,
    cancelUrl,
  });

  assert.equal(res.success, true);
  assert.equal(res.data?.url, "https://checkout.stripe.com/c/pay/cs_test_123");
  assert.equal(checkoutSessionParams.length, 1);

  const built = String(checkoutSessionParams[0].success_url);
  assert.equal(
    built,
    `${successUrl}&session_id={CHECKOUT_SESSION_ID}`,
  );
  assert.equal(checkoutSessionParams[0].cancel_url, cancelUrl);

  const parsedPlaceholder = new URL(built);
  assert.equal(parsedPlaceholder.searchParams.get("tab"), "billing");
  assert.equal(parsedPlaceholder.searchParams.get("checkout"), "success");
  assert.equal(
    parsedPlaceholder.searchParams.get("session_id"),
    "{CHECKOUT_SESSION_ID}",
  );

  const parsedReturned = new URL(
    built.replace("{CHECKOUT_SESSION_ID}", "cs_test_abc123"),
  );
  assert.equal(parsedReturned.searchParams.get("tab"), "billing");
  assert.equal(parsedReturned.searchParams.get("checkout"), "success");
  assert.equal(parsedReturned.searchParams.get("session_id"), "cs_test_abc123");
});

test("createCheckoutSession appends session_id with ? when successUrl has no query string", async () => {
  checkoutSessionParams = [];
  tenantRow = {
    stripe_customer_id: "cus_123",
    brand_config: { business_name: "Acme HVAC" },
    slug: "acme-hvac",
  };
  const successUrl = "https://portal.rankedceo.com/edit/tok-123";
  const cancelUrl = "https://portal.rankedceo.com/edit/tok-123?tab=billing";

  const res = await (await billing()).createCheckoutSession({
    tenantId: "t6",
    packageTier: "standard",
    interval: "year",
    successUrl,
    cancelUrl,
  });

  assert.equal(res.success, true);
  assert.equal(checkoutSessionParams.length, 1);

  const built = String(checkoutSessionParams[0].success_url);
  assert.equal(built, `${successUrl}?session_id={CHECKOUT_SESSION_ID}`);

  const parsedPlaceholder = new URL(built);
  assert.equal(parsedPlaceholder.searchParams.get("checkout"), null);
  assert.equal(
    parsedPlaceholder.searchParams.get("session_id"),
    "{CHECKOUT_SESSION_ID}",
  );

  const parsedReturned = new URL(
    built.replace("{CHECKOUT_SESSION_ID}", "cs_test_xyz789"),
  );
  assert.equal(parsedReturned.searchParams.get("session_id"), "cs_test_xyz789");
});

test("createCheckoutSession preserves hash fragment when appending session_id", async () => {
  checkoutSessionParams = [];
  tenantRow = {
    stripe_customer_id: "cus_123",
    brand_config: { business_name: "Acme HVAC" },
    slug: "acme-hvac",
  };
  const successUrl =
    "https://portal.rankedceo.com/edit/tok-123?tab=billing&checkout=success#summary";

  const res = await (await billing()).createCheckoutSession({
    tenantId: "t7",
    packageTier: "standard",
    interval: "year",
    successUrl,
    cancelUrl: "https://portal.rankedceo.com/edit/tok-123?tab=billing",
  });

  assert.equal(res.success, true);
  assert.equal(checkoutSessionParams.length, 1);

  const built = String(checkoutSessionParams[0].success_url);
  const parsed = new URL(built);
  assert.equal(parsed.searchParams.get("tab"), "billing");
  assert.equal(parsed.searchParams.get("checkout"), "success");
  assert.equal(
    parsed.searchParams.get("session_id"),
    "{CHECKOUT_SESSION_ID}",
  );
  assert.equal(parsed.hash, "#summary");
});
