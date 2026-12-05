import test from "node:test";
import assert from "node:assert/strict";
import { ADDABLE_SECTIONS } from "./layout";
import { SECTION_LIBRARY, defaultContentFor } from "./library";

test("every addable type has a library entry, and reviews is not offered", () => {
  const types = SECTION_LIBRARY.map((e) => e.section).sort();
  assert.deepEqual(types, [...ADDABLE_SECTIONS].sort());
  assert.ok(!types.includes("reviews"));
});

test("default content is a fresh copy each time", () => {
  const a = defaultContentFor("faq") as { headline?: string };
  const b = defaultContentFor("faq") as { headline?: string };
  assert.notEqual(a, b);
  a.headline = "changed";
  assert.notEqual(b.headline, "changed");
});

test("default content invents no reviews, ratings or prices", () => {
  for (const e of SECTION_LIBRARY) {
    const text = JSON.stringify(defaultContentFor(e.section));
    assert.doesNotMatch(text, /ownerReviews|rating|\$\d/i);
  }
});
