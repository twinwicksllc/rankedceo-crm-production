import test from "node:test";
import assert from "node:assert/strict";
import { resolveClientEditSession } from "./edit-session";

type Call = { table: string; column: string; value: unknown };

/** A client whose token lookup finds nothing, recording every lookup. */
function emptyClient(calls: Call[]) {
  return {
    from: (table: string) => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          calls.push({ table, column, value });
          return q;
        },
        single: async () => ({
          data: null,
          error: { code: "PGRST116", message: "no rows" },
        }),
      };
      return q;
    },
  } as unknown as Parameters<typeof resolveClientEditSession>[1];
}

const quiet = async <R>(fn: () => Promise<R>): Promise<R> => {
  const orig = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
};

test("a dashed tenant UUID is not accepted as a review token any more", async () => {
  const calls: Call[] = [];
  const tenantId = "6d3d4324-5ac7-4506-9bf9-f8ca4774b117";
  const r = await quiet(() => resolveClientEditSession(tenantId, emptyClient(calls)));
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.reason, "not_found");
  assert.deepEqual(
    calls.filter((c) => c.column === "tenant_id"),
    [],
    "must not look the key up by tenant_id",
  );
  assert.deepEqual(calls, [
    { table: "tenant_site_config", column: "client_review_token", value: tenantId },
  ]);
});

test("garbage and too-short keys are rejected", async () => {
  const calls: Call[] = [];
  const short = await resolveClientEditSession("abc", emptyClient(calls));
  assert.equal(short.ok, false);
  assert.equal(calls.length, 0);
  const garbage = await quiet(() =>
    resolveClientEditSession("not-a-real-token-at-all", emptyClient(calls)),
  );
  assert.equal(garbage.ok, false);
});
