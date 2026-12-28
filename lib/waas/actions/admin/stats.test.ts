import { test } from "node:test";
import assert from "node:assert/strict";
import Module from "node:module";

type Row = Record<string, unknown>;
let tenants: Row[] = [];

// Minimal in-memory query builder covering the filters getWaasRevenueStats uses.
function query() {
  let rows = [...tenants];
  let head = false;
  const q = {
    select(_cols: string, opts?: { head?: boolean }) {
      head = Boolean(opts?.head);
      return q;
    },
    not(col: string) {
      rows = rows.filter((r) => r[col] != null);
      return q;
    },
    is(col: string) {
      rows = rows.filter((r) => r[col] == null);
      return q;
    },
    order: () => q,
    then(resolve: (v: unknown) => unknown) {
      return resolve({ data: head ? null : rows, count: rows.length, error: null });
    },
  };
  return q;
}

const mocks: Record<string, unknown> = {
  "@/lib/waas/templates/registry": { ALL_TEMPLATES: [] },
  "@/lib/waas/services/template-recommender": {},
  "./_shared": { getAdminClient: () => ({ from: () => query() }) },
  "./_guard": { adminGuard: async () => null },
};
const loader = Module as unknown as { _load: (...a: unknown[]) => unknown };
const realLoad = loader._load;
loader._load = function (this: unknown, ...args: unknown[]) {
  const request = args[0] as string;
  return request in mocks ? mocks[request] : realLoad.apply(this, args);
};

const row = (id: string, extra: Row): Row => ({
  id,
  brand_config: null,
  package_tier: "hosting",
  plan_interval: null,
  stripe_subscription_id: null,
  launch_paid_at: null,
  deleted_at: null,
  created_at: "2026-12-27T00:00:00Z",
  ...extra,
});
const paid = { launch_paid_at: "2026-12-27T15:00:00Z" };
const sub = { package_tier: "standard", plan_interval: "month", stripe_subscription_id: "sub" };

const stats = async () => (await import("./stats")).getWaasRevenueStats();

test("launch payments are counted but excluded from MRR/ARR/subscribers", async () => {
  tenants = [row("a", paid), row("b", paid)];
  const res = await stats();
  assert.equal(res.success, true);
  assert.equal(res.data?.launchPaidCount, 2);
  assert.equal(res.data?.mrr, 0);
  assert.equal(res.data?.arr, 0);
  assert.equal(res.data?.activePaidCount, 0);
  assert.deepEqual(res.data?.recentSubscriptions, []);
});

test("launch count is all-time and independent of subscriptions", async () => {
  tenants = [
    row("launch", paid),
    row("sub", sub),
    row("both", { ...sub, ...paid }),
    row("archived", { ...paid, deleted_at: "2026-12-27T16:00:00Z" }),
    row("unpaid", {}),
  ];
  const res = await stats();
  assert.equal(res.data?.launchPaidCount, 3);
  assert.equal(res.data?.activePaidCount, 2);
  assert.equal(res.data?.mrr, 78);
  assert.equal(res.data?.arr, 936);
});
