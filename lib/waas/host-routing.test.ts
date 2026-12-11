import test from "node:test";
import assert from "node:assert/strict";
import {
  decideWaasPortalHost,
  extractSubdomain,
  isCrmPortalRedirectEnabled,
  isPortalPath,
  portalRedirectTarget,
} from "./host-routing";

const TOKEN = "0123456789abcdef0123456789abcdef";

test("waas host: root shows the landing page", () => {
  assert.deepEqual(decideWaasPortalHost("/"), { action: "landing" });
});

test("waas host: portal, review, api and next internals pass through", () => {
  for (const p of [
    `/edit/${TOKEN}`,
    `/edit/${TOKEN}/preview`,
    "/edit",
    "/review/abc",
    "/api/edit/upload",
    "/api/waas/webhooks/stripe",
    "/_next/data/x.json",
    "/privacy",
    "/terms",
  ]) {
    assert.deepEqual(decideWaasPortalHost(p), { action: "pass" }, p);
  }
});

test("waas host: CRM and app routes are a neutral 404", () => {
  for (const p of [
    "/dashboard",
    "/login",
    "/contacts",
    "/admin/dashboard",
    "/audit/start",
    "/get-started",
    "/editor", // prefix lookalike must not match /edit
    "/reviews",
  ]) {
    assert.deepEqual(decideWaasPortalHost(p), { action: "not-found" }, p);
  }
});

test("isPortalPath matches /edit and children only", () => {
  assert.equal(isPortalPath("/edit"), true);
  assert.equal(isPortalPath(`/edit/${TOKEN}`), true);
  assert.equal(isPortalPath("/editor"), false);
  assert.equal(isPortalPath("/admin/edit"), false);
});

test("portalRedirectTarget keeps path and query on the waas host", () => {
  const prev = process.env.NEXT_PUBLIC_PORTAL_URL;
  delete process.env.NEXT_PUBLIC_PORTAL_URL;
  try {
    assert.equal(
      portalRedirectTarget(`/edit/${TOKEN}`, "?tab=billing&checkout=success"),
      `https://waas.rankedceo.com/edit/${TOKEN}?tab=billing&checkout=success`,
    );
    assert.equal(portalRedirectTarget("/dashboard", ""), null);
  } finally {
    if (prev !== undefined) process.env.NEXT_PUBLIC_PORTAL_URL = prev;
  }
});

test("crm redirect switch is off unless PORTAL_REDIRECT_CRM is 1 or true", () => {
  assert.equal(isCrmPortalRedirectEnabled(undefined), false);
  assert.equal(isCrmPortalRedirectEnabled(""), false);
  assert.equal(isCrmPortalRedirectEnabled("0"), false);
  assert.equal(isCrmPortalRedirectEnabled("1"), true);
  assert.equal(isCrmPortalRedirectEnabled("true"), true);
  assert.equal(isCrmPortalRedirectEnabled("TRUE"), true);
});

test("extractSubdomain: normalizes host casing so waas cannot be bypassed", () => {
  assert.equal(extractSubdomain("waas.rankedceo.com"), "waas");
  assert.equal(extractSubdomain("WAAS.rankedceo.com"), "waas");
  assert.equal(extractSubdomain("Waas.RankedCEO.COM:443"), "waas");
  assert.equal(extractSubdomain("AUDIT.rankedceo.com"), "audit");
});

test("extractSubdomain: existing cases unchanged", () => {
  assert.equal(extractSubdomain("client-a.rankedceo.com"), "client-a");
  assert.equal(extractSubdomain("client-a.com"), null);
  assert.equal(extractSubdomain("rankedceo.com"), null);
  assert.equal(extractSubdomain("localhost:3000"), null);
  assert.equal(extractSubdomain("client-a.localhost:3000"), "client-a");
});
