import test from "node:test";
import assert from "node:assert/strict";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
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
