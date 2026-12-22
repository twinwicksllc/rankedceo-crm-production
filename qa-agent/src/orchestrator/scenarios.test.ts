import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import * as yaml from "js-yaml";
import { loadScenario } from "./ScenarioLoader.js";

const dir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../scenarios",
);

function withEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = [
    "QA_BASE_URL",
    "QA_ADMIN_EMAIL",
    "QA_ADMIN_PASSWORD",
    "QA_CLIENT_REVIEW_TOKEN",
    "QA_UPGRADE_REVIEW_TOKEN",
    "QA_PREMIUM_REVIEW_TOKEN",
    "QA_AUDIT_ID",
  ];
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) process.env[k] = `test-${k.toLowerCase()}`;
  return fn().finally(() => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  });
}

test("loader keeps wait_for state and click dismissOverlaySelector", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "full_lifecycle.yaml"));
    const hidden = s.steps.find((x) => x.id === "s6b_client_assert_approve_button_hidden");
    assert.equal(hidden?.type, "wait_for");
    assert.equal(hidden && "state" in hidden ? hidden.state : undefined, "hidden");
    const click = s.steps.find((x) => x.id === "s15_client_click_overview");
    assert.equal(
      click && "dismissOverlaySelector" in click ? click.dismissOverlaySelector : undefined,
      ".fixed.inset-0",
    );
  });
});

test("every scenario loads and has unique step ids", async () => {
  await withEnv(async () => {
    for (const f of [
      "smoke.yaml",
      "full_lifecycle.yaml",
      "premium_tenant.yaml",
      "reset_upgrade_tenant.yaml",
    ]) {
      const s = await loadScenario(path.join(dir, f));
      const ids = s.steps.map((x) => x.id);
      assert.equal(new Set(ids).size, ids.length, `${f}: duplicate step ids`);
    }
  });
});

test("full lifecycle: client persona uses the upgrade tenant and no approve flow remains", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "full_lifecycle.yaml"));
    const urls = s.steps.flatMap((x) => (x.type === "navigate" ? [x.url] : []));
    const portalUrls = urls.filter((u) => u.startsWith("/edit/"));
    assert.ok(portalUrls.length >= 3);
    for (const u of portalUrls) {
      assert.ok(u.includes("test-qa_upgrade_review_token"), u);
      assert.ok(!u.includes("test-qa_client_review_token"), u);
    }
    // Approval UI may only appear in "hidden" assertions, never as a wait-for-visible or a click.
    for (const x of s.steps) {
      if (x.type === "click") assert.ok(!/Approve/.test(x.selector), x.id);
      if (x.type === "wait_for" && /Approve|dialog/.test(x.selector)) {
        assert.equal(x.state, "hidden", x.id);
      }
    }
    assert.ok(!s.steps.some((x) => x.id.startsWith("s14d_")));
  });
});

test("premium scenario targets the premium tenant and never clicks Launch", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "premium_tenant.yaml"));
    const nav = s.steps.find((x) => x.type === "navigate");
    assert.ok(nav && nav.type === "navigate" && nav.url.includes("test-qa_premium_review_token"));
    for (const x of s.steps) {
      if (x.type === "click") assert.ok(!x.selector.includes("launch"), x.id);
    }
    const ids = s.steps.map((x) => x.id);
    for (const need of [
      "p3_client_assert_launch_card",
      "p3_client_assert_launch_button",
      "p5_client_assert_no_upgrade_cards",
    ]) {
      assert.ok(ids.includes(need), need);
    }
  });
});

test("smoke asserts the pending state for the pending fixture", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "smoke.yaml"));
    const byId = new Map(s.steps.map((x) => [x.id, x]));
    const pending = byId.get("client_assert_pending_card");
    assert.equal(pending?.type === "wait_for" && pending.selector, '[data-testid="portal-pending-review"]');
    const edit = byId.get("client_assert_edit_tab_hidden");
    assert.equal(edit?.type === "wait_for" && edit.state, "hidden");
  });
});

test("full lifecycle s7/s8 target the Premium card a Standard tenant is offered", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "full_lifecycle.yaml"));
    const text = JSON.stringify(s.steps);
    assert.ok(!text.includes("upgrade-btn-standard"));
    assert.ok(!text.includes("upgrade-plan-card-standard"));
    const s8 = s.steps.find((x) => x.id === "s8_client_click_upgrade_premium");
    assert.equal(s8?.type === "click" && s8.selector, '[data-testid="upgrade-btn-premium"]');
    const s7 = s.steps.find((x) => x.id === "s7_client_assert_upgrade_cards");
    assert.equal(s7?.type === "wait_for" && s7.selector, '[data-testid="upgrade-plan-card-premium"]');
    assert.ok(!s.steps.some((x) => x.id === "s8_client_click_upgrade_standard"));
  });
});

test("reset scenario is scoped to the upgrade tenant and fail-closed", async () => {
  await withEnv(async () => {
    const s = await loadScenario(path.join(dir, "reset_upgrade_tenant.yaml"));
    assert.deepEqual(s.modes, ["smoke"]);
    // Never critical: a critical halt opens an issue and blocks later full runs.
    for (const x of s.steps) assert.notEqual(x.severity, "critical", x.id);
    const ids = s.steps.map((x) => x.id);
    const idx = (id: string) => {
      const i = ids.indexOf(id);
      assert.ok(i >= 0, `${id} missing`);
      return i;
    };
    // Every tenant-scoped selector goes through the upgrade tenant's review token.
    const token = "test-qa_upgrade_review_token";
    for (const id of [
      "r2_admin_find_upgrade_tenant_row",
      "r3_admin_open_upgrade_tenant",
      "r3_admin_confirm_same_tenant",
      "r5_admin_open_upgrade_tenant_again",
    ]) {
      const x = s.steps[idx(id)];
      assert.ok(x.type !== "navigate" && "selector" in x && x.selector.includes(token), id);
      assert.equal(x.severity, "error", id);
    }
    // The tenant is proven (same review link on its admin page) before the plan is saved.
    assert.ok(idx("r3_admin_confirm_same_tenant") < idx("r4_admin_select_standard"));
    assert.ok(idx("r4_admin_select_standard") < idx("r4_admin_save_plan"));
    // Proof of the end state: server-rendered tier badge and the client's Premium card.
    assert.ok(idx("r4_admin_save_plan") < idx("r5_admin_assert_tier_standard"));
    assert.ok(idx("r5_admin_assert_tier_standard") < idx("r6_client_assert_premium_upgrade"));
    for (const id of [
      "r5_admin_assert_tier_standard",
      "r6_client_assert_premium_upgrade",
      "r6_client_assert_no_standard_card",
    ]) {
      assert.equal(s.steps[idx(id)].severity, "error", id);
    }
    // Only the Change Plan panel is written to; no Launch, no checkout.
    const clicks = s.steps.flatMap((x) => (x.type === "click" ? [x.selector] : []));
    assert.ok(!clicks.some((c) => /launch|upgrade-btn|checkout/i.test(c)));
  });
});

test("weekly workflow resets the upgrade tenant before the full lifecycle, fail-closed", () => {
  const wf = yaml.load(
    fs.readFileSync(path.join(dir, "../../.github/workflows/qa-weekly.yml"), "utf-8"),
  ) as { jobs: { "full-lifecycle": { steps: Array<Record<string, unknown>> } } };
  const steps = wf.jobs["full-lifecycle"].steps;
  const reset = steps.findIndex((x) => String(x.name).startsWith("Reset upgrade tenant"));
  const full = steps.findIndex((x) => x.name === "Run full lifecycle suite");
  assert.ok(reset >= 0 && full > reset, "reset must run before the full lifecycle");
  const r = steps[reset] as { run: string; if?: string; env: Record<string, string>; "continue-on-error"?: boolean };
  assert.equal(r.run, "npm run reset-upgrade");
  assert.equal(r.if, undefined, "no condition that could skip or mask the reset");
  assert.equal(r["continue-on-error"], undefined);
  assert.equal((steps[full] as { if?: string }).if, undefined, "full lifecycle runs only if the reset passed");
  assert.ok("QA_UPGRADE_REVIEW_TOKEN" in r.env);
  // No payment, mail or self-heal credentials for the reset.
  for (const k of Object.keys(r.env)) assert.ok(!/STRIPE|RESEND|OPENAI|SELF_HEAL|SERVICE_ROLE/.test(k), k);
});
