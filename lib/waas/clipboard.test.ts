import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copyTextToClipboard } from "./clipboard";

test("copies when the API exists", async () => {
  let got = "";
  const ok = await copyTextToClipboard("x", {
    clipboard: { writeText: async (t) => { got = t; } },
  });
  assert.equal(ok, true);
  assert.equal(got, "x");
});

test("no navigator, no clipboard, or no writeText: false, no throw", async () => {
  assert.equal(await copyTextToClipboard("x", undefined), false);
  assert.equal(await copyTextToClipboard("x", {}), false);
  assert.equal(await copyTextToClipboard("x", { clipboard: {} }), false);
});

test("synchronous throw and rejection both return false", async () => {
  assert.equal(
    await copyTextToClipboard("x", {
      clipboard: { writeText: () => { throw new Error("denied"); } },
    }),
    false,
  );
  assert.equal(
    await copyTextToClipboard("x", {
      clipboard: { writeText: () => Promise.reject(new Error("denied")) },
    }),
    false,
  );
});

test("copy controls use the helper and show a failure state", () => {
  for (const f of ["app/get-started/onboarding-success.tsx", "app/edit/[reviewToken]/portal-home.tsx"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /copyTextToClipboard/, f);
    assert.doesNotMatch(src, /navigator\.clipboard/, f);
  }
  assert.match(readFileSync("app/get-started/onboarding-success.tsx", "utf8"), /copyFailed/);
});

test("pending-review state renders without portal data", () => {
  const src = readFileSync("app/edit/[reviewToken]/portal-shell.tsx", "utf8");
  assert.match(src, /activeTab === "overview" && !portalData && awaitingBuild/);
  assert.match(src, /activeTab === "overview" && !portalData && !awaitingBuild/);
  assert.match(src, /PendingReviewCard/);
});
