import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PORTAL_URL,
  getPortalBaseUrl,
  getPortalUrl,
  isReviewToken,
} from "./portal-url";

const TOKEN = "0123456789abcdef0123456789abcdef";
const TENANT_UUID = "c3ec8f08-5d73-4c22-bc93-0bbcaabcd3a9";

function withPortalUrl(value: string | undefined, fn: () => void) {
  const prev = process.env.NEXT_PUBLIC_PORTAL_URL;
  if (value === undefined) delete process.env.NEXT_PUBLIC_PORTAL_URL;
  else process.env.NEXT_PUBLIC_PORTAL_URL = value;
  try {
    fn();
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_PORTAL_URL;
    else process.env.NEXT_PUBLIC_PORTAL_URL = prev;
  }
}

test("isReviewToken accepts 32 hex characters only", () => {
  assert.equal(isReviewToken(TOKEN), true);
  assert.equal(isReviewToken(TOKEN.toUpperCase()), true);
  assert.equal(isReviewToken(TENANT_UUID), false); // dashed tenant UUID
  assert.equal(isReviewToken("short"), false);
  assert.equal(isReviewToken(""), false);
  assert.equal(isReviewToken(null), false);
  assert.equal(isReviewToken(undefined), false);
});

test("getPortalUrl defaults to the waas host", () => {
  withPortalUrl(undefined, () => {
    assert.equal(getPortalBaseUrl(), DEFAULT_PORTAL_URL);
    assert.equal(getPortalUrl(TOKEN), `https://waas.rankedceo.com/edit/${TOKEN}`);
  });
});

test("getPortalUrl honours NEXT_PUBLIC_PORTAL_URL and trims trailing slashes", () => {
  withPortalUrl("https://portal.example.test///", () => {
    assert.equal(getPortalUrl(TOKEN), `https://portal.example.test/edit/${TOKEN}`);
  });
});

test("getPortalUrl returns null for a tenant UUID or empty token", () => {
  assert.equal(getPortalUrl(TENANT_UUID), null);
  assert.equal(getPortalUrl(null), null);
  assert.equal(getPortalUrl(""), null);
});

test("getPortalUrl appends a tab", () => {
  withPortalUrl(undefined, () => {
    assert.equal(
      getPortalUrl(TOKEN, "billing"),
      `https://waas.rankedceo.com/edit/${TOKEN}?tab=billing`,
    );
  });
});
