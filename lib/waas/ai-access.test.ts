import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_LOCKED_MESSAGE,
  getTenantAiAccess,
  isAiUnlocked,
  type AiAccessClient,
} from "./ai-access";
import { canViewPreview } from "./preview-access";

type Res = {
  data: { funnel_stage?: string | null; status?: string | null } | null;
  error: { message: string; code?: string } | null;
};

/** Fake tenants table. `responses` are returned in order, one per select. */
function fake(responses: Res[]) {
  const selects: string[] = [];
  const client: AiAccessClient = {
    from() {
      return {
        select(cols: string) {
          selects.push(cols);
          return {
            eq() {
              return {
                maybeSingle: () => Promise.resolve(responses.shift() as Res),
              };
            },
          };
        },
      };
    },
  };
  return { client, selects };
}

describe("isAiUnlocked", () => {
  it("is locked for the free-build stages and unknown values", () => {
    for (const funnelStage of [null, undefined, "onboarded", "free_build_ready", "bogus"]) {
      assert.equal(isAiUnlocked({ funnelStage, tenantStatus: "pending_review" }), false);
    }
  });
  it("unlocks at paid_in_polish_queue and live", () => {
    assert.equal(isAiUnlocked({ funnelStage: "paid_in_polish_queue", tenantStatus: "pending_review" }), true);
    assert.equal(isAiUnlocked({ funnelStage: "live", tenantStatus: "active" }), true);
  });
  it("unlocks an active tenant even with no funnel stage (pre-migration live customers)", () => {
    assert.equal(isAiUnlocked({ funnelStage: null, tenantStatus: "active" }), true);
  });
  it("stays locked for suspended and onboarding tenants", () => {
    assert.equal(isAiUnlocked({ funnelStage: null, tenantStatus: "suspended" }), false);
    assert.equal(isAiUnlocked({ funnelStage: null, tenantStatus: "onboarding" }), false);
  });
});

describe("getTenantAiAccess", () => {
  it("locks a free build", async () => {
    const { client } = fake([{ data: { funnel_stage: "free_build_ready", status: "pending_review" }, error: null }]);
    assert.deepEqual(await getTenantAiAccess(client, "t"), { unlocked: false, reason: "locked" });
  });
  it("unlocks a paid tenant", async () => {
    const { client } = fake([{ data: { funnel_stage: "paid_in_polish_queue", status: "pending_review" }, error: null }]);
    assert.equal((await getTenantAiAccess(client, "t")).unlocked, true);
  });
  it("falls back to status only when the funnel_stage column is missing", async () => {
    const { client, selects } = fake([
      { data: null, error: { message: 'column "funnel_stage" does not exist', code: "42703" } },
      { data: { status: "active" }, error: null },
    ]);
    const r = await getTenantAiAccess(client, "t");
    assert.equal(r.unlocked, true);
    assert.deepEqual(selects, ["funnel_stage, status", "status"]);
  });
  it("stays locked pre-migration for a tenant that is not active", async () => {
    const { client } = fake([
      { data: null, error: { message: "no column funnel_stage", code: "42703" } },
      { data: { status: "pending_review" }, error: null },
    ]);
    assert.equal((await getTenantAiAccess(client, "t")).unlocked, false);
  });
  it("fails closed on other errors, a missing tenant and thrown errors", async () => {
    assert.deepEqual(
      await getTenantAiAccess(fake([{ data: null, error: { message: "timeout" } }]).client, "t"),
      { unlocked: false, reason: "error" },
    );
    assert.equal((await getTenantAiAccess(fake([{ data: null, error: null }]).client, "t")).unlocked, false);
    const throwing: AiAccessClient = {
      from() {
        throw new Error("boom");
      },
    };
    assert.equal((await getTenantAiAccess(throwing, "t")).unlocked, false);
  });
});

describe("canViewPreview", () => {
  it("never renders from a bare tenant ID", () => {
    assert.equal(canViewPreview({ isAdmin: false }), false);
    assert.equal(canViewPreview({ isAdmin: false, tokenParam: null, tenantToken: "abc" }), false);
  });
  it("renders for the tenant's own token only", () => {
    assert.equal(canViewPreview({ isAdmin: false, tokenParam: "abc", tenantToken: "abc" }), true);
    assert.equal(canViewPreview({ isAdmin: false, tokenParam: "abd", tenantToken: "abc" }), false);
    assert.equal(canViewPreview({ isAdmin: false, tokenParam: "abc", tenantToken: null }), false);
    assert.equal(canViewPreview({ isAdmin: false, tokenParam: "", tenantToken: "" }), false);
  });
  it("renders for a platform admin", () => {
    assert.equal(canViewPreview({ isAdmin: true }), true);
  });
});

// Source-level guards: every client-facing AI entry point must be gated, and the
// free build must not dispatch Tier 2 unless the tenant is unlocked.
describe("AI entry points are gated", () => {
  const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), "utf8");

  it("rewrite, rewrite variants, section regenerate and variant regenerate check access first", () => {
    const rewrite = read("lib/waas/actions/client-edit/ai-rewrite.ts");
    assert.equal(rewrite.match(/getTenantAiAccess\(/g)?.length, 2);
    assert.ok(read("lib/waas/actions/client-edit/section-regen.ts").includes("getTenantAiAccess("));
    const review = read("lib/waas/actions/admin/client-review.ts");
    const fn = review.indexOf("export async function regenerateSelectedVariantByReviewToken");
    assert.ok(fn > 0);
    const gate = review.indexOf("getTenantAiAccess(", fn);
    const quota = review.indexOf("client_regen_count", fn);
    assert.ok(gate > fn && gate < quota, "gate must run before the regen quota and any generation");
    assert.ok(AI_LOCKED_MESSAGE.length > 0);
  });

  it("Tier 2 is dispatched only for an unlocked tenant", () => {
    const idx = read("lib/waas/services/generate-initial-site/index.ts");
    assert.match(idx, /tier2Dispatched =\s*Boolean\(process\.env\.GEMINI_API_KEY\) && aiAccess\.unlocked/);
  });

  it("the preview route checks canViewPreview before rendering", () => {
    const page = read("app/_preview/[tenantId]/page.tsx");
    assert.ok(page.indexOf("canViewPreview") < page.indexOf("<SectionRenderer"));
  });
});
