// =============================================================================
// lib/waas/sections/layout.ts
// Layout rules for the client Layout tab (B4+B3 plan, PR 3). Pure functions, no
// I/O. The server action (lib/waas/actions/client-edit/layout.ts) calls
// `buildLayout` to check a requested layout against the stored one and produce
// the new sections array; nothing else may decide what a valid layout is.
//
// A request lists the whole desired layout, top to bottom:
//   { kind: "keep",      id, enabled }       an existing section, new position/visibility
//   { kind: "duplicate", from, enabled }     a copy of an existing section (new id)
//   { kind: "add",       section }           a new section of a library type (starter content from library.ts)
// An existing section that is not listed is removed. Kept sections are never
// edited here: only their position (`order`) and `enabled` change, so content,
// config and ids survive a layout change untouched.
// =============================================================================

import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";
import { defaultContentFor } from "@/lib/waas/sections/library";
import {
  isSectionLike,
  isValidSectionId,
  newSectionId,
} from "@/lib/waas/sections/section-ids";

/** DEC-0015: maximum copies per section type (same number as the regen limit). */
export const MAX_SECTIONS_PER_TYPE = 3;

/** Hero is always first and always on. */
export const FIRST_SECTION: SectionId = "hero";

/**
 * Cannot be removed or hidden. The deploy-readiness checks already require
 * these three to be enabled (getCoreSectionFailures), so the Layout tab and the
 * readiness contract agree.
 */
export const LOCKED_SECTIONS: ReadonlySet<SectionId> = new Set<SectionId>([
  "hero",
  "services",
  "booking",
]);

/** Types limited to a single section (they are locked, so more would be odd). */
export const SINGLE_COPY_SECTIONS: ReadonlySet<SectionId> = new Set<SectionId>([
  "hero",
  "booking",
]);

/** Types a client may add or duplicate. Reviews is off until owners can enter real reviews (DEC-0004). Financing is off until the Layout tab can set its links and the tenant's financing flag (it renders nothing, or dead links, otherwise). */
export const ADDABLE_SECTIONS: ReadonlyArray<SectionId> = [
  "answer-first-aeo",
  "bento-emergency",
  "services",
  "trust",
  "about",
  "faq",
  "how-it-works",
  "gallery",
];

export const LAYOUT_EVENT_PATH = "layout";
export const MAX_LAYOUT_SECTIONS = 40;

/** Section ids listed in a stored layout snapshot (the old_value/new_value of a layout event). */
export function idsFromLayoutSnapshot(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((e) => (isRecord(e) ? e.id : undefined))
      .filter((id): id is string => isValidSectionId(id));
  } catch {
    return [];
  }
}

export type LayoutEntry =
  | { kind: "keep"; id: string; enabled: boolean }
  | { kind: "duplicate"; from: string; enabled: boolean }
  | { kind: "add"; section: SectionId };

export type BuildLayoutResult =
  | {
      ok: true;
      sections: SectionConfig[];
      /** One line per change, e.g. "moved services", for the history event. */
      summary: string;
      changed: boolean;
    }
  | { ok: false; error: string };

const ADDABLE = new Set<string>(ADDABLE_SECTIONS);

/** A section the client may remove: only ones that are not the original of their type. */
export function isRemovable(section: SectionConfig): boolean {
  if (LOCKED_SECTIONS.has(section.section)) return false;
  // The original of a type has id === type. Copies carry a suffix.
  return isValidSectionId(section.id) && section.id !== section.section;
}

function fail(error: string): BuildLayoutResult {
  return { ok: false, error };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/**
 * Check the shape of an untrusted request (it comes from the browser).
 * Returns the typed entries or an error message.
 */
export function parseLayoutRequest(
  raw: unknown,
): { ok: true; entries: LayoutEntry[] } | { ok: false; error: string } {
  if (!Array.isArray(raw))
    return { ok: false, error: "Layout must be a list." };
  if (raw.length === 0 || raw.length > MAX_LAYOUT_SECTIONS) {
    return {
      ok: false,
      error: `Layout must have between 1 and ${MAX_LAYOUT_SECTIONS} sections.`,
    };
  }
  const entries: LayoutEntry[] = [];
  for (const item of raw) {
    if (!isRecord(item)) return { ok: false, error: "Invalid layout entry." };
    if (item.kind === "keep") {
      if (!isValidSectionId(item.id) || typeof item.enabled !== "boolean") {
        return { ok: false, error: "Invalid layout entry." };
      }
      entries.push({ kind: "keep", id: item.id, enabled: item.enabled });
    } else if (item.kind === "duplicate") {
      if (!isValidSectionId(item.from) || typeof item.enabled !== "boolean") {
        return { ok: false, error: "Invalid layout entry." };
      }
      entries.push({
        kind: "duplicate",
        from: item.from,
        enabled: item.enabled,
      });
    } else if (item.kind === "add") {
      if (typeof item.section !== "string" || !ADDABLE.has(item.section)) {
        return { ok: false, error: "That section type cannot be added." };
      }
      entries.push({ kind: "add", section: item.section as SectionId });
    } else {
      return { ok: false, error: "Invalid layout entry." };
    }
  }
  return { ok: true, entries };
}

/**
 * Validate a requested layout against the stored sections and build the new
 * sections array (with `order` renumbered 0..n-1 in the new sequence).
 *
 * `retiredIds` are ids that once existed in this variant (found in its edit
 * history) so a new section never reuses one. `rng` is injectable for tests.
 */
export function buildLayout(
  stored: ReadonlyArray<unknown>,
  entries: ReadonlyArray<LayoutEntry>,
  retiredIds: ReadonlySet<string> = new Set(),
  rng: () => number = Math.random,
): BuildLayoutResult {
  const current = stored.filter(isSectionLike);
  if (current.length !== stored.length) {
    // Legacy stray entries (see isSectionLike) would be dropped by a full replace.
    return fail(
      "This site's layout has unexpected data. Please contact support.",
    );
  }
  const byId = new Map<string, SectionConfig>();
  for (const s of current) {
    if (!isValidSectionId(s.id)) {
      return fail(
        "This site's sections do not have ids yet. Please contact support.",
      );
    }
    byId.set(s.id, s);
  }

  const taken = new Set<string>([...byId.keys(), ...retiredIds]);
  const kept = new Set<string>();
  const notes: string[] = [];
  const next: SectionConfig[] = [];

  for (const entry of entries) {
    if (entry.kind === "keep") {
      const base = byId.get(entry.id);
      if (!base) return fail("A section in your layout no longer exists.");
      if (kept.has(entry.id)) return fail("A section appears twice.");
      kept.add(entry.id);
      if (!entry.enabled && LOCKED_SECTIONS.has(base.section)) {
        return fail(`The ${base.section} section cannot be hidden.`);
      }
      next.push({ ...base, enabled: entry.enabled });
    } else if (entry.kind === "duplicate") {
      const base = byId.get(entry.from);
      if (!base) return fail("The section to duplicate no longer exists.");
      if (base.section === "reviews") {
        return fail("The reviews section cannot be duplicated.");
      }
      if (!ADDABLE.has(base.section)) {
        return fail(`The ${base.section} section cannot be duplicated.`);
      }
      const id = newSectionId(base.section, taken, rng);
      taken.add(id);
      next.push({
        ...(JSON.parse(JSON.stringify(base)) as SectionConfig),
        id,
        enabled: entry.enabled,
      });
      notes.push(`duplicated ${base.section}`);
    } else {
      const id = newSectionId(entry.section, taken, rng);
      taken.add(id);
      next.push({
        id,
        section: entry.section,
        enabled: true,
        order: 0,
        config: {},
        content: defaultContentFor(entry.section),
      });
      notes.push(`added ${entry.section}`);
    }
  }

  // Removals: everything stored and not listed.
  for (const s of current) {
    if (kept.has(s.id as string)) continue;
    if (!isRemovable(s)) {
      return fail(
        LOCKED_SECTIONS.has(s.section)
          ? `The ${s.section} section cannot be removed.`
          : `The original ${s.section} section cannot be removed; hide it instead.`,
      );
    }
    notes.push(`removed ${s.section}`);
  }

  // Structural rules on the result.
  if (next[0]?.section !== FIRST_SECTION) {
    return fail("The hero section must stay first.");
  }
  if (next[0].enabled !== true)
    return fail("The hero section cannot be hidden.");

  const counts = new Map<SectionId, number>();
  for (const s of next) counts.set(s.section, (counts.get(s.section) ?? 0) + 1);
  for (const type of LOCKED_SECTIONS) {
    if (!counts.get(type)) return fail(`The ${type} section is required.`);
  }
  for (const [type, n] of counts) {
    const max = SINGLE_COPY_SECTIONS.has(type) ? 1 : MAX_SECTIONS_PER_TYPE;
    if (n > max) {
      return fail(
        max === 1
          ? `Only one ${type} section is allowed.`
          : `You can have at most ${max} ${type} sections.`,
      );
    }
  }
  for (const type of LOCKED_SECTIONS) {
    if (!next.some((s) => s.section === type && s.enabled)) {
      return fail(`The ${type} section cannot be hidden.`);
    }
  }

  const renumbered = next.map((s, i) => ({ ...s, order: i }));

  // Did anything change? Compare id order, visibility and the set of sections.
  const before = current.map((s) => `${s.id}:${s.enabled !== false}`).join("|");
  const after = renumbered.map((s) => `${s.id}:${s.enabled}`).join("|");
  // Stale or non-contiguous stored `order` values also count as a change, so
  // the 0..n-1 renumbering gets saved.
  const orderStale = current.some((s, i) => s.order !== i);
  const changed = before !== after || orderStale;
  const keptNow = renumbered.filter((s) => kept.has(s.id as string));
  const keptBefore = current.filter((s) => kept.has(s.id as string));
  if (keptNow.some((s, i) => s.id !== keptBefore[i]?.id)) {
    notes.push("reordered sections");
  }
  if (
    keptNow.some(
      (s) => (byId.get(s.id as string)?.enabled !== false) !== s.enabled,
    )
  ) {
    notes.push("changed section visibility");
  }

  return {
    ok: true,
    sections: renumbered,
    summary: notes.join(", ") || "no change",
    changed,
  };
}
