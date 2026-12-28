import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildOpportunities } from "./findings";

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
    });
    assert.equal(
      result.some((o) => o.type === "on_page_missing_meta_description"),
      true,
    );
  });
});
