import test from "node:test";
import assert from "node:assert/strict";
import { saveTenantAnalytics, type TenantReadClient } from "./analytics-store";
import type { GuardedClient } from "@/lib/waas/sections/guarded-write";

type Row = {
  brand_config: Record<string, unknown> | null;
  slug: string;
  updated_at: string | null;
};

// A tiny in-memory "tenants" table. `onRead` lets a test change the row after
// the code has read it, to simulate another writer.
function fake(row: Row | null, onRead?: (row: Row, reads: number) => void) {
  let reads = 0;
  const writes: Record<string, unknown>[] = [];
  const client = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                single: async () => {
                  if (!row) return { data: null, error: { message: "none" } };
                  reads++;
                  const snapshot = JSON.parse(JSON.stringify(row)) as Row;
                  onRead?.(row, reads);
                  return { data: snapshot, error: null };
                },
              };
            },
          };
        },
        update(values: Record<string, unknown>) {
          const filters: Record<string, unknown> = {};
          const q = {
            eq(c: string, v: unknown) {
              filters[c] = v;
              return q;
            },
            is(c: string, v: unknown) {
              filters[c] = v;
              return q;
            },
            async select() {
              if (!row) return { data: [], error: null };
              const match =
                (filters.updated_at ?? null) === (row.updated_at ?? null);
              if (!match) return { data: [], error: null };
              writes.push(values);
              row.brand_config = values.brand_config as Row["brand_config"];
              row.updated_at = values.updated_at as string;
              return { data: [{ id: "t" }], error: null };
            },
          };
          return q;
        },
      };
    },
  } as unknown as TenantReadClient & GuardedClient;
  return { client, writes, reads: () => reads };
}

const A = { ga4_measurement_id: "G-ABCD1234", gtm_container_id: null };

test("merges only analytics and keeps other brand_config keys", async () => {
  const row: Row = {
    brand_config: {
      hero_image_url: "x",
      analytics: { ga4_measurement_id: null },
    },
    slug: "acme",
    updated_at: "2026-01-01T00:00:00Z",
  };
  const f = fake(row);
  const r = await saveTenantAnalytics(f.client, "t", A, { now: () => "NOW" });
  assert.deepEqual(r, { status: "saved", slug: "acme" });
  assert.equal(row.brand_config?.hero_image_url, "x");
  assert.deepEqual(row.brand_config?.analytics, A);
  assert.equal(row.updated_at, "NOW");
});

test("a concurrent change between read and write is not overwritten", async () => {
  const row: Row = {
    brand_config: { hero_image_url: "old" },
    slug: "acme",
    updated_at: "2026-01-01T00:00:00Z",
  };
  // after the first read, another writer changes the hero image and updated_at
  const f = fake(row, (r, reads) => {
    if (reads === 1) {
      r.brand_config = { hero_image_url: "new" };
      r.updated_at = "2026-01-02T00:00:00Z";
    }
  });
  const r = await saveTenantAnalytics(f.client, "t", A, { now: () => "NOW" });
  assert.equal(r.status, "saved");
  assert.equal(f.reads(), 2); // retried after the conflict
  assert.equal(row.brand_config?.hero_image_url, "new"); // the other change survived
  assert.deepEqual(row.brand_config?.analytics, A);
});

test("gives up with a conflict when the row keeps changing", async () => {
  const row: Row = {
    brand_config: {},
    slug: "acme",
    updated_at: "0",
  };
  const f = fake(row, (r, reads) => {
    r.updated_at = String(reads + 1);
  });
  const r = await saveTenantAnalytics(f.client, "t", A, { attempts: 3 });
  assert.deepEqual(r, { status: "conflict" });
  assert.equal(f.writes.length, 0);
});

test("missing tenant is reported", async () => {
  const f = fake(null);
  assert.deepEqual(await saveTenantAnalytics(f.client, "t", A), {
    status: "not_found",
  });
});

// ---- both-project save ----
import { saveTenantAnalyticsBoth } from "./analytics-store";

const empty = { ga4_measurement_id: null, gtm_container_id: null };

test("saveTenantAnalyticsBoth writes WaaS then CRM; CRM missing is not a failure", async () => {
  const waas = fake({ brand_config: { a: 1 }, slug: "s", updated_at: "u0" });
  const crm = fake(null);
  const r = await saveTenantAnalyticsBoth(
    waas.client as never,
    crm.client as never,
    "t1",
    { ga4_measurement_id: "G-ABCD1234", gtm_container_id: null },
  );
  assert.deepEqual(r, { status: "saved", slug: "s", crmCopy: "missing" });
  assert.equal(waas.writes.length, 1);
});

test("saveTenantAnalyticsBoth does not touch CRM when WaaS tenant is missing", async () => {
  const crm = fake({ brand_config: {}, slug: "s", updated_at: "u0" });
  const r = await saveTenantAnalyticsBoth(
    fake(null).client as never,
    crm.client as never,
    "t1",
    empty,
  );
  assert.equal(r.status, "waas_not_found");
  assert.equal(crm.writes.length, 0);
});
