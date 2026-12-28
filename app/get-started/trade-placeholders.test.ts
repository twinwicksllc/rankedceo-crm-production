import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  domainPlaceholderFromBusinessName,
  getTradePlaceholders,
} from "./trade-placeholders";

describe("getTradePlaceholders", () => {
  it("gives plumbing businesses plumbing examples, never HVAC", () => {
    const p = getTradePlaceholders("Plumbing");
    assert.match(p.usp, /plumb/i);
    assert.doesNotMatch(p.usp, /hvac|nate|furnace/i);
    assert.match(p.targetKeywords, /plumber|water heater|drain/i);
  });

  it("gives HVAC businesses HVAC examples, never plumbing", () => {
    const p = getTradePlaceholders("HVAC");
    assert.match(p.usp, /heating|cooling|nate/i);
    assert.doesNotMatch(p.usp, /plumb/i);
    assert.match(p.targetKeywords, /hvac|ac repair|furnace/i);
    assert.doesNotMatch(p.targetKeywords, /plumber/i);
  });

  it("falls back to trade-neutral placeholders for Other, custom trades, or unselected trade", () => {
    for (const trade of [null, undefined, "", "Other", "Digital Services"]) {
      const p = getTradePlaceholders(trade);
      assert.doesNotMatch(p.usp, /hvac|plumb|nate|furnace/i);
      assert.doesNotMatch(p.servicesOffered, /drain cleaning|water heater|hvac/i);
      assert.doesNotMatch(p.targetKeywords, /plumber|hvac/i);
      assert.equal(p.domain, "yourbusiness");
    }
  });
});

describe("domainPlaceholderFromBusinessName", () => {
  it("derives a clean domain hint from the business name", () => {
    assert.equal(
      domainPlaceholderFromBusinessName("Twin Wicks Digital Solutions LLC", "Other"),
      "twinwicksdigitalsolutions",
    );
  });

  it("falls back to trade-aware or neutral domain placeholder when business name is empty", () => {
    assert.equal(domainPlaceholderFromBusinessName("", "Other"), "yourbusiness");
    assert.equal(domainPlaceholderFromBusinessName("", "Plumbing"), "acmeplumbing");
  });
});
