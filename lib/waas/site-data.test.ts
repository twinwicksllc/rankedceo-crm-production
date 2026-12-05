import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCanonicalUrl } from "./site-data";
import type { ResolvedTenant } from "./templates/types";

const t = (o: Partial<ResolvedTenant>) =>
  ({ slug: "acme", subdomain: null, domain: null, ...o }) as unknown as ResolvedTenant;

test("buildCanonicalUrl prefers custom domain, then subdomain, then /sites path", () => {
  assert.equal(buildCanonicalUrl(t({ domain: "acme.com", subdomain: "acme" })), "https://acme.com");
  assert.equal(buildCanonicalUrl(t({ subdomain: "acme" })), "https://acme.rankedceo.com");
  assert.match(buildCanonicalUrl(t({})), /\/sites\/acme$/);
});
