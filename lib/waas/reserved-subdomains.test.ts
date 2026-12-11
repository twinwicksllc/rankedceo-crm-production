import test from "node:test";
import assert from "node:assert/strict";
import {
  RESERVED_SUBDOMAINS,
  isReservedSubdomainName,
} from "./reserved-subdomains";

test("waas is reserved so the portal host never hits the tenant lookup", () => {
  assert.ok(RESERVED_SUBDOMAINS.has("waas"));
});

test("platform hosts are reserved", () => {
  for (const name of ["audit", "crm", "www", "smile", "hvac", "plumbing", "electrical"]) {
    assert.equal(isReservedSubdomainName(name), true, name);
  }
});

test("accepts bare labels and full hostnames, case-insensitively", () => {
  assert.equal(isReservedSubdomainName("WAAS"), true);
  assert.equal(isReservedSubdomainName(" waas "), true);
  assert.equal(isReservedSubdomainName("waas.rankedceo.com"), true);
});

test("ordinary tenant subdomains and empty values are not reserved", () => {
  assert.equal(isReservedSubdomainName("acme-plumbing"), false);
  assert.equal(isReservedSubdomainName(""), false);
  assert.equal(isReservedSubdomainName(null), false);
  assert.equal(isReservedSubdomainName(undefined), false);
});
