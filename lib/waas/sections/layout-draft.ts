// =============================================================================
// lib/waas/sections/layout-draft.ts
// Client-side draft of a layout while the owner edits it in the Layout tab
// (B4+B3 plan, PR 4). Pure functions, no I/O. The draft is turned into the
// request `applyLayoutChange` takes; the server re-checks every rule, so these
// helpers only decide what the UI offers.
// =============================================================================

import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";
import {
  ADDABLE_SECTIONS,
  FIRST_SECTION,
  LOCKED_SECTIONS,
  MAX_SECTIONS_PER_TYPE,
  SINGLE_COPY_SECTIONS,
  type LayoutEntry,
} from "@/lib/waas/sections/layout";

export type DraftItem =
  | {
      key: string;
      kind: "keep";
      id: string;
      section: SectionId;
      enabled: boolean;
    }
  | {
      key: string;
      kind: "duplicate";
      from: string;
      section: SectionId;
      enabled: boolean;
    }
  | { key: string; kind: "add"; section: SectionId; enabled: true };

export type Draft = DraftItem[];

/** Draft from stored sections (array order). Returns null if any lacks a valid id. */
export function draftFromSections(
  sections: ReadonlyArray<Pick<SectionConfig, "id" | "section" | "enabled">>,
): Draft | null {
  const out: Draft = [];
  for (const s of sections) {
    if (typeof s.id !== "string" || !s.id) return null;
    out.push({
      key: s.id,
      kind: "keep",
      id: s.id,
      section: s.section,
      enabled: s.enabled !== false,
    });
  }
  return out;
}

export function draftToRequest(draft: Draft): LayoutEntry[] {
  return draft.map((d) =>
    d.kind === "keep"
      ? { kind: "keep", id: d.id, enabled: d.enabled }
      : d.kind === "duplicate"
        ? { kind: "duplicate", from: d.from, enabled: d.enabled }
        : { kind: "add", section: d.section },
  );
}

export function countOfType(draft: Draft, type: SectionId): number {
  return draft.filter((d) => d.section === type).length;
}

/** Can a section of this type be added or duplicated right now? */
export function canAddType(draft: Draft, type: SectionId): boolean {
  if (!ADDABLE_SECTIONS.includes(type)) return false;
  const max = SINGLE_COPY_SECTIONS.has(type) ? 1 : MAX_SECTIONS_PER_TYPE;
  return countOfType(draft, type) < max;
}

export function isLocked(item: DraftItem): boolean {
  return LOCKED_SECTIONS.has(item.section);
}

/** Added/duplicated sections can always be removed; originals (id === type) cannot. */
export function canRemove(item: DraftItem): boolean {
  if (LOCKED_SECTIONS.has(item.section)) return false;
  return item.kind !== "keep" || item.id !== item.section;
}

export function canMove(draft: Draft, from: number, to: number): boolean {
  if (from === to || from < 0 || to < 0) return false;
  if (from >= draft.length || to >= draft.length) return false;
  // Hero stays first: it cannot move, and nothing can take its place.
  if (draft[from].section === FIRST_SECTION) return false;
  if (to === 0) return false;
  return true;
}

export function moveItem(draft: Draft, from: number, to: number): Draft {
  if (!canMove(draft, from, to)) return draft;
  const next = [...draft];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

export function toggleItem(draft: Draft, key: string): Draft {
  return draft.map((d) =>
    d.key === key && d.kind !== "add" && !isLocked(d)
      ? { ...d, enabled: !d.enabled }
      : d,
  );
}

export function removeItem(draft: Draft, key: string): Draft {
  return draft.filter((d) => d.key !== key || !canRemove(d));
}

/** Insert a copy right after its source. Copies of new items are new items of the same type. */
export function duplicateItem(
  draft: Draft,
  key: string,
  newKey: string,
): Draft {
  const i = draft.findIndex((d) => d.key === key);
  if (i === -1) return draft;
  const src = draft[i];
  if (!canAddType(draft, src.section)) return draft;
  const copy: DraftItem =
    src.kind === "add"
      ? { key: newKey, kind: "add", section: src.section, enabled: true }
      : {
          key: newKey,
          kind: "duplicate",
          from: src.kind === "keep" ? src.id : src.from,
          section: src.section,
          enabled: src.enabled,
        };
  const next = [...draft];
  next.splice(i + 1, 0, copy);
  return next;
}

/** Add a library section just before booking if present, else at the end. */
export function addItem(draft: Draft, type: SectionId, newKey: string): Draft {
  if (!canAddType(draft, type)) return draft;
  const item: DraftItem = {
    key: newKey,
    kind: "add",
    section: type,
    enabled: true,
  };
  const at = draft.findIndex((d) => d.section === "booking");
  const next = [...draft];
  next.splice(at === -1 ? next.length : at, 0, item);
  return next;
}

/** Did the owner change anything? (Compared with the stored draft.) */
export function isDirty(draft: Draft, saved: Draft): boolean {
  const sig = (d: Draft) =>
    d.map((x) => `${x.kind}:${x.key}:${x.enabled}`).join("|");
  return sig(draft) !== sig(saved);
}
