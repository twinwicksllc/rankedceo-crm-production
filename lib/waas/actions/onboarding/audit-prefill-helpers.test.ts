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

  it("handles standalone trailing ZIP after a recognized state (NAP format)", () => {
    assert.deepEqual(
      parseLocationString("123 Main St, Lake Villa, IL, 60046"),
      { city: "Lake Villa", state: "IL" },
    );
    assert.deepEqual(
      parseLocationString("123 Main St, Lake Villa, IL, 60046, USA"),
      { city: "Lake Villa", state: "IL" },
    );
    assert.deepEqual(
      parseLocationString("123 Main St, Lake Villa, Illinois, 60046-1234"),
      { city: "Lake Villa", state: "IL" },
    );
    assert.deepEqual(
      resolveLocationFromAudit({
        locationDetected: "Lake County, IL",
        report: {
          gbp: {
            found: true,
            nap: {
              site: { address: "123 Main St, Lake Villa, IL, 60046" },
            },
            place: { address: "123 Main St, Lake Villa, IL 60046" },
          },
        } as never,
      }),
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
  it("recognizes the same business across LLC suffix, shortened DBA, or domain matches", () => {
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
    assert.equal(
      isSameBusinessAsAudit("TwinWicks", {
        auditedName: "Twin Wicks Digital Solutions",
        targetUrl: "https://twinwicks.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Plumbing LLC", {
        auditedName: "Lake Villa Plumbing Co.",
        targetUrl: "https://lakevillaplumbing.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Plumbing", {
        auditedName: "Lake Villa Plumbing & Heating",
        targetUrl: "https://lakevillaplumbing.com",
      }),
      true,
    );
  });

  it("matches exact legal names even when token filtering would empty the token list", () => {
    assert.equal(
      isSameBusinessAsAudit("A & B LLC", {
        auditedName: "A & B LLC",
        targetUrl: "https://ab-example.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("a & b llc", {
        auditedName: "A & B LLC",
        targetUrl: "https://ab-example.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("A & B", {
        auditedName: "A & B LLC",
        targetUrl: "https://ab-example.com",
      }),
      true,
    );
    assert.equal(
      isSameBusinessAsAudit("C & D LLC", {
        auditedName: "A & B LLC",
        targetUrl: "https://ab-example.com",
      }),
      false,
    );
  });

  it("does NOT match distinct businesses that only share a city/geographic prefix", () => {
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Plumbing", {
        auditedName: "Lake Villa HVAC",
        targetUrl: "https://lakevillahvac.com",
        location: "Lake Villa, IL",
      }),
      false,
    );
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Plumbing", {
        auditedName: "Lake Villa HVAC",
        targetUrl: "https://lakevilla.com",
      }),
      false,
    );
    assert.equal(
      isSameBusinessAsAudit("North Lake Villa Plumbing", {
        auditedName: "North Lake Villa HVAC",
        targetUrl: "https://northlakevillahvac.com",
      }),
      false,
    );
    assert.equal(
      isSameBusinessAsAudit("Lake Villa Services", {
        auditedName: "Lake Villa HVAC",
        targetUrl: "https://lakevillahvac.com",
        location: "Lake Villa, IL",
      }),
      false,
    );
    assert.equal(
      isSameBusinessAsAudit("Chicago Electrical Services", {
        auditedName: "Chicago Plumbing Services",
        targetUrl: "https://chicagoplumbing.com",
        location: "Chicago, IL",
      }),
      false,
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
