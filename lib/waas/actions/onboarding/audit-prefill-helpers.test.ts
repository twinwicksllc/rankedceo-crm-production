import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  isSameBusinessAsAudit,
  parseLocationString,
  resolveBusinessNameFromAudit,
  resolveLocationFromAudit,
} from "./audit-prefill-helpers";

describe("resolveBusinessNameFromAudit", () => {
  it("preserves exact full legal name without truncation or casing distortion", () => {
    assert.equal(
      resolveBusinessNameFromAudit({
        requestorCompany: "Twin Wicks Digital Solutions",
        targetUrl: "https://twinwicks.com",
      }),
      "Twin Wicks Digital Solutions",
    );
    assert.equal(
      resolveBusinessNameFromAudit({
        requestorCompany: "McDonald's HVAC & Plumbing LLC",
        targetUrl: "https://mcdonaldshvac.com",
      }),
      "McDonald's HVAC & Plumbing LLC",
    );
  });

  it("uses site NAP / GBP full name instead of truncating to domain slug", () => {
    assert.equal(
      resolveBusinessNameFromAudit({
        requestorCompany: null,
        targetUrl: "https://twinwicks.com",
        report: {
          gbp: {
            found: true,
            place: { title: "Twin Wicks Digital Solutions" },
            nap: { site: { name: "Twin Wicks Digital Solutions" } },
          },
        } as never,
      }),
      "Twin Wicks Digital Solutions",
    );
  });

  it("falls back to domain name only when no explicit/site/GBP name exists", () => {
    assert.equal(
      resolveBusinessNameFromAudit({
        requestorCompany: null,
        targetUrl: "https://acme-plumbing.com",
        report: {} as never,
      }),
      "Acme Plumbing",
    );
  });
});

describe("parseLocationString & resolveLocationFromAudit", () => {
  it("rejects county names as city while preserving 2-letter state", () => {
    assert.deepEqual(parseLocationString("Lake County, IL"), {
      city: null,
      state: "IL",
    });
    assert.deepEqual(parseLocationString("Lake County, Illinois"), {
      city: null,
      state: "IL",
    });
  });

  it("extracts exact city and 2-letter state from full street addresses", () => {
    assert.deepEqual(
      parseLocationString("123 Main St, Lake Villa, IL 60046"),
      { city: "Lake Villa", state: "IL" },
    );
    assert.deepEqual(
      parseLocationString("123 Main St, Lake Villa, IL 60046, USA"),
      { city: "Lake Villa", state: "IL" },
    );
  });

  it("prefers exact city from site/GBP or location_detected over county keyword_detected_location", () => {
    assert.deepEqual(
      resolveLocationFromAudit({
        locationDetected: "Lake Villa, IL",
        report: {
          provider_meta: {
            keyword_detected_location: "Lake County, IL",
          },
        } as never,
      }),
      { city: "Lake Villa", state: "IL" },
    );

    assert.deepEqual(
      resolveLocationFromAudit({
        locationDetected: "Lake County, IL",
        report: {
          gbp: {
            found: true,
            place: { address: "55 Cedar Ave, Lake Villa, IL 60046" },
            nap: { site: { address: null } },
          },
          provider_meta: {
            keyword_detected_location: "Lake County, IL",
          },
        } as never,
      }),
      { city: "Lake Villa", state: "IL" },
    );
  });
});

describe("isSameBusinessAsAudit", () => {
  it("recognizes the same business across LLC suffix or domain matches", () => {
    assert.equal(
      isSameBusinessAsAudit("Twin Wicks Digital Solutions LLC", {
        auditedName: "Twin Wicks Digital Solutions",
        targetUrl: "https://twinwicks.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("Twin Wicks", {
        auditedName: "Twin Wicks Digital Solutions",
        targetUrl: "https://twinwicks.com",
      }),
      true,
    );
  });

  it("detects when a different business is being onboarded to block cross-contamination", () => {
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Plumbing Co.", {
        auditedName: "Twin Wicks Digital Solutions",
        targetUrl: "https://twinwicks.com",
      }),
      false,
    );
  });
});
