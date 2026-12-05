import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildServicePageJsonLd,
  deriveServicePages,
  findServicePage,
  slugifyServiceName,
} from "./service-pages";
import type { SectionConfig } from "./templates/types";

const sec = (
  section: string,
  items: unknown[],
  enabled = true,
): SectionConfig =>
  ({ section, enabled, content: { items } }) as unknown as SectionConfig;

test("slugifyServiceName", () => {
  assert.equal(slugifyServiceName("Water Heater Repair"), "water-heater-repair");
  assert.equal(slugifyServiceName("AC & Heating"), "ac-and-heating");
  assert.equal(slugifyServiceName("Café Plumbing!"), "cafe-plumbing");
  assert.equal(slugifyServiceName("!!!"), "");
});

test("derives pages from enabled service sections only", () => {
  const pages = deriveServicePages([
    sec("services", [{ title: "Drain Cleaning", description: " Fast " }]),
    sec("services", [{ title: "Hidden" }], false),
    sec("about", [{ title: "Not a service" }]),
    sec("bento-emergency", [{ title: "24/7 Emergency" }]),
  ]);
  assert.deepEqual(
    pages.map((p) => [p.slug, p.description]),
    [
      ["drain-cleaning", "Fast"],
      ["24-7-emergency", undefined],
    ],
  );
});

test("dedupes titles and disambiguates slug collisions", () => {
  const pages = deriveServicePages([
    sec("services", [
      { title: "AC Repair" },
      { title: "ac repair" },
      { title: "AC-Repair" },
      { title: "" },
      { title: "!!!" },
      { nope: true },
    ]),
  ]);
  assert.deepEqual(pages.map((p) => p.slug), ["ac-repair", "ac-repair-2"]);
});

test("overrides win by slug but keep slug", () => {
  const sections = [sec("services", [{ title: "Roofing", description: "old" }])];
  const [page] = deriveServicePages(sections, [
    { slug: "roofing", description: "new", faq: [{ question: "q", answer: "a" }] },
    { slug: "other", description: "ignored" },
  ]);
  assert.equal(page.description, "new");
  assert.equal(page.slug, "roofing");
  assert.equal(page.faq?.length, 1);
});

test("findServicePage returns null for unknown slug", () => {
  assert.equal(findServicePage([sec("services", [{ title: "A" }])], "b"), null);
});

test("buildServicePageJsonLd", () => {
  const ld = buildServicePageJsonLd({
    page: { slug: "a", name: "A", description: "d" },
    pageUrl: "https://x.com/services/a",
    businessName: "X",
    businessUrl: "https://x.com",
    serviceAreas: ["Austin"],
  });
  assert.equal(ld["@type"], "Service");
  assert.equal(ld.name, "A");
  assert.deepEqual(ld.areaServed, [{ "@type": "Place", name: "Austin" }]);
});

test("services section without items falls back to the trade list", () => {
  const empty = { section: "services", enabled: true, content: {} } as unknown as SectionConfig;
  const pages = deriveServicePages([empty], [], "Plumbing");
  assert.equal(pages[0].slug, "drain-cleaning");
  assert.equal(pages.length, 6);
  // unknown / generic trades produce no pages
  assert.equal(deriveServicePages([empty], [], "default").length, 0);
  assert.equal(deriveServicePages([empty], [], null).length, 0);
  // explicit items win over the fallback
  assert.equal(
    deriveServicePages([sec("services", [{ title: "Only One" }])], [], "Plumbing").length,
    1,
  );
});
