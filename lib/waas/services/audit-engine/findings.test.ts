import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildOpportunities,
  detectHomepageMetaDescriptionPresence,
  hasPersistedHomepageMetaDescription,
  isMissingMetaDescriptionFinding,
} from "./findings";

describe("buildOpportunities meta description reconciliation", () => {
  it("drops contradictory missing-meta-description finding when crawl confirmed a meta description exists", () => {
    const result = buildOpportunities({
      missingKeywords: [],
      speed: [],
      onPage: [
        {
          id: "on_page_missing_meta_description",
          title: "No meta description found",
          fix: "Add a meta description.",
          severity: "warning",
          impact: "medium",
        },
        {
          id: "on_page_meta_description_length",
          title: "Meta description is too short",
          fix: "Expand to 120-160 characters.",
          severity: "warning",
          impact: "low",
        },
      ],
    });
    assert.equal(
      result.some((o) => o.type === "on_page_missing_meta_description"),
      false,
    );
    assert.equal(
      result.some((o) => o.type === "on_page_meta_description_length"),
      true,
    );
  });

  it("drops contradictory Lighthouse meta-description opportunity when homepageHasMetaDescription is true", () => {
    const result = buildOpportunities({
      missingKeywords: [],
      speed: [
        {
          id: "meta-description",
          title: "Document does not have a meta description",
          savings_ms: 0,
          impact: "warning",
        },
        {
          id: "render-blocking-resources",
          title: "Eliminate render-blocking resources",
          savings_ms: 1200,
          impact: "critical",
        },
      ],
      onPage: [],
      homepageHasMetaDescription: true,
    });
    assert.equal(
      result.some((o) => isMissingMetaDescriptionFinding(o.type, o.description)),
      false,
    );
    assert.equal(
      result.some((o) => o.type === "render-blocking-resources"),
      true,
    );
  });

  it("keeps missing-meta-description finding when crawl truly found none", () => {
    const result = buildOpportunities({
      missingKeywords: [],
      speed: [],
      onPage: [
        {
          id: "on_page_missing_meta_description",
          title: "No meta description found",
          fix: "Add a meta description.",
          severity: "warning",
          impact: "medium",
        },
      ],
      homepageHasMetaDescription: false,
    });
    assert.equal(
      result.some((o) => o.type === "on_page_missing_meta_description"),
      true,
    );
  });
});

describe("homepage meta description presence detection and persisted report reader", () => {
  it("detects presence from crawled pages[].meta_description or clean homepage crawl", () => {
    assert.equal(
      detectHomepageMetaDescriptionPresence({
        pagesCrawled: 1,
        findings: [],
        pages: [{ meta_description: "Trusted local plumber in Lake Villa." }],
      }),
      true,
    );
    assert.equal(
      detectHomepageMetaDescriptionPresence({
        pagesCrawled: 1,
        findings: [],
        pages: [{ meta_description: "" }],
      }),
      false,
    );
    assert.equal(
      detectHomepageMetaDescriptionPresence({
        pagesCrawled: 3,
        findings: [],
      }),
      true,
    );
    assert.equal(
      detectHomepageMetaDescriptionPresence({
        pagesCrawled: 1,
        findings: [{ id: "on_page_missing_meta_description" }],
      }),
      false,
    );
    assert.equal(detectHomepageMetaDescriptionPresence(null), null);
  });

  it("reads persisted provider_meta flag and AuditOnPage pages[].meta_description", () => {
    assert.equal(
      hasPersistedHomepageMetaDescription({
        provider_meta: { on_page_homepage_has_meta_description: true },
      }),
      true,
    );
    assert.equal(
      hasPersistedHomepageMetaDescription({
        provider_meta: { on_page_homepage_has_meta_description: false },
        on_page: { pages: [{ meta_description: "ignored when explicit false" }] },
      }),
      false,
    );
    assert.equal(
      hasPersistedHomepageMetaDescription({
        on_page: { pages: [{ meta_description: "Real homepage meta description" }] },
      }),
      true,
    );
    assert.equal(
      hasPersistedHomepageMetaDescription({
        technical_issues: [{ type: "on_page_meta_description_length" }],
      }),
      true,
    );
    assert.equal(
      hasPersistedHomepageMetaDescription({
        technical_issues: [{ type: "meta-description" }],
      }),
      false,
    );
  });
});
