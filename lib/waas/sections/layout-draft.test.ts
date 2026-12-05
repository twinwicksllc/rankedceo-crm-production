import test from "node:test";
import assert from "node:assert/strict";
import type { SectionId } from "@/lib/waas/templates/types";
import {
  addItem,
  canMove,
  canRemove,
  draftFromSections,
  draftToRequest,
  duplicateItem,
  isDirty,
  moveItem,
  removeItem,
  toggleItem,
} from "./layout-draft";

const s = (id: string, section: SectionId, enabled = true) => ({
  id,
  section,
  enabled,
});
const base = () =>
  draftFromSections([
    s("hero", "hero"),
    s("services", "services"),
    s("faq", "faq"),
    s("faq-abc123", "faq"),
    s("booking", "booking"),
  ])!;

test("draftFromSections refuses sections without ids", () => {
  assert.equal(
    draftFromSections([{ id: undefined, section: "hero", enabled: true }]),
    null,
  );
});

test("hero cannot move and nothing can move above it", () => {
  const d = base();
  assert.equal(canMove(d, 0, 2), false);
  assert.equal(canMove(d, 2, 0), false);
  assert.equal(moveItem(d, 2, 0), d);
  assert.equal(moveItem(d, 2, 1)[1].key, "faq");
});

test("locked sections cannot be hidden or removed; originals cannot be removed", () => {
  let d = base();
  d = toggleItem(d, "hero");
  d = toggleItem(d, "services");
  assert.ok(d.every((x) => x.enabled));
  d = toggleItem(d, "faq");
  assert.equal(d.find((x) => x.key === "faq")!.enabled, false);
  assert.equal(canRemove(d.find((x) => x.key === "faq")!), false);
  assert.equal(removeItem(d, "faq").length, d.length);
  assert.equal(removeItem(d, "faq-abc123").length, d.length - 1);
});

test("duplicate and add respect the per-type limit", () => {
  let d = base();
  d = duplicateItem(d, "faq", "n1");
  assert.equal(d.length, 6);
  assert.equal(duplicateItem(d, "faq", "n2").length, 6); // already 3 faq
  assert.equal(duplicateItem(d, "booking", "n3").length, 6); // single copy
  assert.equal(addItem(d, "faq", "n4").length, 6);
  assert.equal(addItem(d, "reviews", "n5").length, 6);
  const added = addItem(d, "gallery", "g1");
  assert.equal(added[added.length - 2].key, "g1"); // before booking
});

test("draftToRequest maps keep, duplicate and add; duplicate of a new item is an add", () => {
  let d = base();
  d = duplicateItem(d, "services", "n1");
  d = addItem(d, "gallery", "g1");
  d = duplicateItem(d, "g1", "g2");
  const req = draftToRequest(d);
  assert.deepEqual(req[2], {
    kind: "duplicate",
    from: "services",
    enabled: true,
  });
  assert.deepEqual(
    req.filter((r) => r.kind === "add"),
    [
      { kind: "add", section: "gallery" },
      { kind: "add", section: "gallery" },
    ],
  );
});

test("isDirty", () => {
  const d = base();
  assert.equal(isDirty(d, base()), false);
  assert.equal(isDirty(moveItem(d, 3, 2), base()), true);
});
