import test from "node:test";
import assert from "node:assert/strict";
import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";
import { defaultContentFor } from "./library";
import {
  MAX_SECTIONS_PER_TYPE,
  buildLayout,
  idsFromLayoutSnapshot,
  isRemovable,
  parseLayoutRequest,
  type LayoutEntry,
} from "./layout";

const sec = (
  id: string,
  section: SectionId,
  order: number,
  enabled = true,
): SectionConfig =>
  ({
    id,
    section,
    enabled,
    order,
    config: { k: id },
    content: { headline: `h-${id}` },
  }) as SectionConfig;

const base = (): SectionConfig[] => [
  sec("hero", "hero", 0),
  sec("services", "services", 1),
  sec("about", "about", 2),
  sec("faq", "faq", 3),
  sec("booking", "booking", 4),
];

const keepAll = (s: SectionConfig[]): LayoutEntry[] =>
  s.map((x) => ({ kind: "keep", id: x.id as string, enabled: x.enabled }));

// deterministic ids: rng cycles
const rng = () => 0.1;

test("unchanged layout is accepted and reports no change", () => {
  const s = base();
  const r = buildLayout(s, keepAll(s));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.changed, false);
    assert.deepEqual(
      r.sections.map((x) => x.order),
      [0, 1, 2, 3, 4],
    );
  }
});

test("reorder renumbers order and keeps content untouched", () => {
  const s = base();
  const e = keepAll(s);
  [e[2], e[3]] = [e[3], e[2]];
  const r = buildLayout(s, e);
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.deepEqual(
      r.sections.map((x) => x.id),
      ["hero", "services", "faq", "about", "booking"],
    );
    assert.deepEqual(
      r.sections.map((x) => x.order),
      [0, 1, 2, 3, 4],
    );
    assert.equal(r.sections[2].content?.headline, "h-faq");
    assert.equal(r.changed, true);
    assert.match(r.summary, /reordered/);
  }
});

test("hero must stay first", () => {
  const s = base();
  const e = keepAll(s);
  [e[0], e[1]] = [e[1], e[0]];
  const r = buildLayout(s, e);
  assert.equal(r.ok, false);
});

test("hero, services and booking cannot be hidden", () => {
  for (const id of ["hero", "services", "booking"]) {
    const s = base();
    const e = keepAll(s).map((x) =>
      x.kind === "keep" && x.id === id ? { ...x, enabled: false } : x,
    );
    assert.equal(buildLayout(s, e).ok, false, id);
  }
});

test("hero, services and booking cannot be removed", () => {
  for (const id of ["hero", "services", "booking"]) {
    const s = base();
    const e = keepAll(s).filter((x) => !(x.kind === "keep" && x.id === id));
    assert.equal(buildLayout(s, e).ok, false, id);
  }
});

test("an original (id = type) optional section can be hidden but not removed", () => {
  const s = base();
  const hidden = keepAll(s).map((x) =>
    x.kind === "keep" && x.id === "about" ? { ...x, enabled: false } : x,
  );
  assert.equal(buildLayout(s, hidden).ok, true);
  const removed = keepAll(s).filter(
    (x) => !(x.kind === "keep" && x.id === "about"),
  );
  assert.equal(buildLayout(s, removed).ok, false);
  assert.equal(isRemovable(sec("about", "about", 0)), false);
  assert.equal(isRemovable(sec("about-k3f9a2", "about", 0)), true);
});

test("a copy can be removed", () => {
  const s = [...base(), sec("faq-abc123", "faq", 5)];
  const e = keepAll(s).filter(
    (x) => !(x.kind === "keep" && x.id === "faq-abc123"),
  );
  const r = buildLayout(s, e);
  assert.equal(r.ok, true);
  if (r.ok) assert.match(r.summary, /removed faq/);
});

test("duplicate makes a deep copy with a new id", () => {
  const s = base();
  const e: LayoutEntry[] = [
    ...keepAll(s).slice(0, 3),
    { kind: "duplicate", from: "about", enabled: true },
    ...keepAll(s).slice(3),
  ];
  const r = buildLayout(s, e, new Set(), rng);
  assert.equal(r.ok, true);
  if (r.ok) {
    const copy = r.sections[3];
    assert.match(copy.id as string, /^about-[a-z0-9]{6}$/);
    assert.notEqual(copy.id, "about");
    assert.deepEqual(copy.content, r.sections[2].content);
    assert.notEqual(copy.content, r.sections[2].content); // not the same object
    assert.match(r.summary, /duplicated about/);
  }
});

test("new ids avoid existing and retired ids", () => {
  const s = base();
  // rng 0.1 always draws the same suffix; retire that id so a draw must differ or throw
  const first = buildLayout(
    s,
    [...keepAll(s), { kind: "duplicate", from: "about", enabled: true }],
    new Set(),
    rng,
  );
  assert.equal(first.ok, true);
  const id = first.ok ? (first.sections[5].id as string) : "";
  assert.throws(() =>
    buildLayout(
      s,
      [...keepAll(s), { kind: "duplicate", from: "about", enabled: true }],
      new Set([id]),
      rng,
    ),
  );
});

test("at most 3 copies of a type", () => {
  const s = [
    ...base(),
    sec("faq-aaaaaa", "faq", 5),
    sec("faq-bbbbbb", "faq", 6),
  ];
  assert.equal(buildLayout(s, keepAll(s)).ok, true);
  const r = buildLayout(s, [
    ...keepAll(s),
    { kind: "duplicate", from: "faq", enabled: true },
  ]);
  assert.equal(r.ok, false);
  assert.equal(MAX_SECTIONS_PER_TYPE, 3);
});

test("hero and booking allow a single copy; they cannot be added or duplicated", () => {
  const s = base();
  assert.equal(
    buildLayout(s, [
      ...keepAll(s),
      { kind: "duplicate", from: "booking", enabled: true },
    ]).ok,
    false,
  );
  assert.equal(
    parseLayoutRequest([{ kind: "add", section: "hero" }]).ok,
    false,
  );
  assert.equal(
    parseLayoutRequest([{ kind: "add", section: "booking" }]).ok,
    false,
  );
});

test("reviews cannot be added or duplicated", () => {
  assert.equal(
    parseLayoutRequest([{ kind: "add", section: "reviews" }]).ok,
    false,
  );
  const s = [...base(), sec("reviews", "reviews", 5)];
  const r = buildLayout(s, [
    ...keepAll(s),
    { kind: "duplicate", from: "reviews", enabled: true },
  ]);
  assert.equal(r.ok, false);
});

test("add creates an empty section of a library type", () => {
  const s = base();
  const r = buildLayout(
    s,
    [
      ...keepAll(s).slice(0, 4),
      { kind: "add", section: "gallery" },
      ...keepAll(s).slice(4),
    ],
    new Set(),
    rng,
  );
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.sections[4].section, "gallery");
    assert.deepEqual(r.sections[4].content, defaultContentFor("gallery"));
    assert.match(r.summary, /added gallery/);
  }
});

test("unknown, repeated or missing ids are rejected", () => {
  const s = base();
  assert.equal(
    buildLayout(s, [...keepAll(s), { kind: "keep", id: "nope", enabled: true }])
      .ok,
    false,
  );
  assert.equal(
    buildLayout(s, [...keepAll(s), { kind: "keep", id: "faq", enabled: true }])
      .ok,
    false,
  );
  assert.equal(
    buildLayout(s, [
      ...keepAll(s),
      { kind: "duplicate", from: "nope", enabled: true },
    ]).ok,
    false,
  );
});

test("sections without ids are refused (backfill must run first)", () => {
  const s = base().map((x) => ({ ...x, id: undefined }));
  assert.equal(buildLayout(s, []).ok, false);
});

test("parseLayoutRequest rejects malformed input", () => {
  for (const bad of [
    null,
    "x",
    {},
    [],
    [null],
    [{ kind: "keep", id: "A B", enabled: true }],
    [{ kind: "keep", id: "hero", enabled: "yes" }],
    [{ kind: "teleport" }],
    Array.from({ length: 41 }, () => ({
      kind: "keep",
      id: "hero",
      enabled: true,
    })),
  ]) {
    assert.equal(parseLayoutRequest(bad).ok, false);
  }
  assert.equal(
    parseLayoutRequest([{ kind: "keep", id: "hero", enabled: true }]).ok,
    true,
  );
});

test("stored layout is not mutated", () => {
  const s = base();
  const snapshot = JSON.stringify(s);
  buildLayout(s, [
    ...keepAll(s),
    { kind: "duplicate", from: "about", enabled: true },
  ]);
  assert.equal(JSON.stringify(s), snapshot);
});

test("stray non-section entries in the stored layout are rejected, not dropped", () => {
  const s = base();
  const withStray = [...s, null, { content: "x" }] as unknown[];
  assert.equal(buildLayout(withStray, keepAll(s)).ok, false);
});

test("stale stored order values count as a change so they get renumbered", () => {
  const s = base().map((x, i) => ({ ...x, order: i + 1 }));
  const r = buildLayout(s, keepAll(s));
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.changed, true);
    assert.deepEqual(
      r.sections.map((x) => x.order),
      [0, 1, 2, 3, 4],
    );
  }
});

test("idsFromLayoutSnapshot reads ids from a stored snapshot and ignores junk", () => {
  assert.deepEqual(
    idsFromLayoutSnapshot(
      JSON.stringify([
        { id: "hero", section: "hero", enabled: true },
        { id: "faq-abc123", section: "faq", enabled: false },
        { id: "BAD ID" },
        null,
      ]),
    ),
    ["hero", "faq-abc123"],
  );
  assert.deepEqual(idsFromLayoutSnapshot(null), []);
  assert.deepEqual(idsFromLayoutSnapshot("not json"), []);
  assert.deepEqual(idsFromLayoutSnapshot("{}"), []);
});
