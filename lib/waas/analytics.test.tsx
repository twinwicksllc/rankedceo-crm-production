import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import {
  validateGa4Id,
  validateGtmId,
  resolveTenantAnalytics,
  buildGa4InitScript,
  buildGtmScript,
} from "./analytics";
import { TenantAnalytics } from "../../components/waas/TenantAnalytics";

// The component is compiled with the classic JSX runtime under tsx.
(globalThis as unknown as { React: typeof React }).React = React;

describe("validateGa4Id", () => {
  it("trims, uppercases, accepts valid", () => {
    assert.deepEqual(validateGa4Id("  g-abc123xyz "), {
      ok: true,
      value: "G-ABC123XYZ",
    });
  });
  it("empty clears", () => {
    assert.deepEqual(validateGa4Id("  "), { ok: true, value: null });
    assert.deepEqual(validateGa4Id(undefined), { ok: true, value: null });
  });
  it("rejects bad input", () => {
    for (const bad of [
      "UA-123-1",
      "G-AB",
      "G-ABCDEFGHIJKLM",
      "G-AB'C1",
      "G-ABC1;alert(1)",
      "GTM-ABCD12",
    ]) {
      assert.equal(validateGa4Id(bad).ok, false, bad);
    }
  });
});

describe("validateGtmId", () => {
  it("accepts valid and normalizes", () => {
    assert.deepEqual(validateGtmId(" gtm-ab12cd "), {
      ok: true,
      value: "GTM-AB12CD",
    });
  });
  it("rejects bad input", () => {
    for (const bad of [
      "GTM-AB",
      "GTM-ABCDEFGHIJK",
      "G-ABCD12",
      "GTM-</script>",
      "GTM-AB 12",
    ]) {
      assert.equal(validateGtmId(bad).ok, false, bad);
    }
  });
});

describe("resolveTenantAnalytics", () => {
  it("returns nulls when absent or invalid", () => {
    assert.deepEqual(resolveTenantAnalytics(null), {
      ga4_measurement_id: null,
      gtm_container_id: null,
    });
    assert.deepEqual(
      resolveTenantAnalytics({
        analytics: { ga4_measurement_id: "x'y", gtm_container_id: 5 },
      }),
      { ga4_measurement_id: null, gtm_container_id: null },
    );
  });
});

describe("script builders", () => {
  it("embed IDs as JSON string literals and refuse invalid input", () => {
    assert.match(buildGa4InitScript("G-ABCD12"), /gtag\('config',"G-ABCD12"\)/);
    assert.match(buildGtmScript("GTM-ABCD12"), /"GTM-ABCD12"\);$/);
    assert.equal(buildGa4InitScript("G-A');alert(1)//"), "");
    assert.equal(buildGtmScript("bad"), "");
  });
});

describe("TenantAnalytics gating", () => {
  it("renders nothing when empty", () => {
    assert.equal(TenantAnalytics({ brandConfig: {} }), null);
    assert.equal(
      TenantAnalytics({
        brandConfig: {
          analytics: { ga4_measurement_id: "", gtm_container_id: null },
        },
      }),
      null,
    );
  });
  it("renders only what is set", () => {
    const ga = JSON.stringify(
      TenantAnalytics({
        brandConfig: { analytics: { ga4_measurement_id: "G-ABCD12" } },
      }),
    );
    assert.match(ga, /G-ABCD12/);
    assert.doesNotMatch(ga, /GTM-/);
    const gtm = JSON.stringify(
      TenantAnalytics({
        brandConfig: { analytics: { gtm_container_id: "GTM-ABCD12" } },
      }),
    );
    assert.match(gtm, /GTM-ABCD12/);
    assert.doesNotMatch(gtm, /gtag\/js/);
  });
  it("ignores invalid stored IDs", () => {
    assert.equal(
      TenantAnalytics({
        brandConfig: { analytics: { ga4_measurement_id: "bad'; x" } },
      }),
      null,
    );
  });
});
