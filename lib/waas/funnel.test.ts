import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  WAAS_FUNNEL_STAGES,
  advanceFunnelStage,
  isForwardMove,
  parseFunnelStage,
  stagesBefore,
  type FunnelClient,
} from "./funnel";

// In-memory fake of the one UPDATE the helper issues. It applies the same rule
// the .or() filter encodes: match only when the stored stage is NULL or earlier.
function fakeClient(
  initial: string | null,
  opts: { error?: { message: string; code?: string } } = {},
) {
  const row = { id: "t1", funnel_stage: initial as string | null, funnel_stage_updated_at: null as string | null, launch_paid_at: null as string | null };
  const calls: string[] = [];
  const client: FunnelClient = {
    from() {
      return {
        update(values) {
          let id = "";
          let filter = "";
          const b = {
            eq(_c: string, v: string) { id = v; return b; },
            or(f: string) { filter = f; calls.push(f); return b; },
            select() {
              if (opts.error) return Promise.resolve({ data: null, error: opts.error });
              const allowed = filter.match(/in\.\(([^)]*)\)/)?.[1]?.split(",") ?? [];
              const matches =
                id === row.id &&
                (row.funnel_stage === null || allowed.includes(row.funnel_stage));
              if (matches) Object.assign(row, values);
              return Promise.resolve({ data: matches ? [{ id }] : [], error: null });
            },
          };
          return b;
        },
      };
    },
  };
  return { client, row, calls };
}

describe("funnel stage helpers", () => {
  it("orders the four stages and parses unknown values to null", () => {
    assert.deepEqual([...WAAS_FUNNEL_STAGES], ["onboarded", "free_build_ready", "paid_in_polish_queue", "live"]);
    assert.equal(parseFunnelStage("live"), "live");
    assert.equal(parseFunnelStage("nonsense"), null);
    assert.equal(parseFunnelStage(undefined), null);
  });
  it("isForwardMove is strict and treats null as earliest", () => {
    assert.equal(isForwardMove(null, "onboarded"), true);
    assert.equal(isForwardMove("onboarded", "live"), true);
    assert.equal(isForwardMove("live", "live"), false);
    assert.equal(isForwardMove("live", "onboarded"), false);
  });
  it("stagesBefore lists strictly earlier stages", () => {
    assert.deepEqual(stagesBefore("onboarded"), []);
    assert.deepEqual(stagesBefore("paid_in_polish_queue"), ["onboarded", "free_build_ready"]);
  });
});

describe("advanceFunnelStage", () => {
  it("moves forward from NULL and writes the timestamp and extras", async () => {
    const { client, row } = fakeClient(null);
    const r = await advanceFunnelStage(client, "t1", "free_build_ready", { launch_paid_at: "x" });
    assert.deepEqual(r, { ok: true, changed: true, stage: "free_build_ready" });
    assert.equal(row.funnel_stage, "free_build_ready");
    assert.ok(row.funnel_stage_updated_at);
    assert.equal(row.launch_paid_at, "x");
  });
  it("is idempotent: a repeat call changes nothing", async () => {
    const { client, row } = fakeClient("onboarded");
    const first = await advanceFunnelStage(client, "t1", "live");
    const stamp = row.funnel_stage_updated_at;
    const second = await advanceFunnelStage(client, "t1", "live");
    assert.equal(first.ok && first.changed, true);
    assert.equal(second.ok && second.changed, false);
    assert.equal(row.funnel_stage_updated_at, stamp);
  });
  it("never moves backward and does not write extras on a refused move", async () => {
    const { client, row } = fakeClient("live");
    const r = await advanceFunnelStage(client, "t1", "free_build_ready", { launch_paid_at: "x" });
    assert.deepEqual(r, { ok: true, changed: false, stage: "free_build_ready" });
    assert.equal(row.funnel_stage, "live");
    assert.equal(row.launch_paid_at, null);
  });
  it("may skip stages forward", async () => {
    const { client, row } = fakeClient("onboarded");
    await advanceFunnelStage(client, "t1", "live");
    assert.equal(row.funnel_stage, "live");
  });
  it("onboarded filter matches only NULL (no earlier stages)", async () => {
    const { client, calls } = fakeClient(null);
    await advanceFunnelStage(client, "t1", "onboarded");
    assert.equal(calls[0], "funnel_stage.is.null");
  });
  it("returns column_missing instead of throwing before migration 037", async () => {
    const { client } = fakeClient(null, { error: { message: 'column "funnel_stage" of relation "tenants" does not exist', code: "42703" } });
    const r = await advanceFunnelStage(client, "t1", "onboarded");
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.reason, "column_missing");
  });
  it("returns db_error for other failures", async () => {
    const { client } = fakeClient(null, { error: { message: "timeout" } });
    const r = await advanceFunnelStage(client, "t1", "onboarded");
    assert.equal(!r.ok && r.reason, "db_error");
  });
  it("rejects an invalid stage", async () => {
    const { client } = fakeClient(null);
    const r = await advanceFunnelStage(client, "t1", "bogus" as never);
    assert.equal(!r.ok && r.reason, "invalid_stage");
  });
});

describe("advanceFunnelStage never throws into the caller", () => {
  it("turns a thrown client error into db_error", async () => {
    const throwing = {
      from() {
        throw new Error("network down");
      },
    } as unknown as FunnelClient;
    const r = await advanceFunnelStage(throwing, "t1", "onboarded");
    assert.equal(!r.ok && r.reason, "db_error");
  });
});
