"use client";

// =============================================================================
// app/edit/[reviewToken]/layout-tab.tsx
// Client "Layout" tab (B4+B3 plan, PR 4): reorder, show/hide, add, duplicate
// and remove sections. Saves the whole layout through applyLayoutChange, which
// re-checks every rule on the server. The buttons here only mirror those rules.
// =============================================================================

import React, { useId, useState } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { applyLayoutChange } from "@/lib/waas/actions/client-edit/layout";
import { SECTION_LABELS } from "@/lib/waas/client-edit/editable-fields";
import { ADDABLE_SECTIONS } from "@/lib/waas/sections/layout";
import { SECTION_LIBRARY } from "@/lib/waas/sections/library";
import {
  addItem,
  canAddType,
  canMove,
  canRemove,
  draftFromSections,
  draftToRequest,
  duplicateItem,
  isDirty,
  isLocked,
  moveItem,
  removeItem,
  toggleItem,
  type Draft,
  type DraftItem,
} from "@/lib/waas/sections/layout-draft";
import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";

export interface LayoutTabSection {
  id?: string;
  section: SectionId;
  enabled: boolean;
}

interface LayoutTabProps {
  reviewToken: string;
  variantIndex: number | null;
  /** null = the sections could not be loaded. */
  sections: LayoutTabSection[] | null;
  locked?: boolean;
}

let keySeq = 0;
const newKey = () => `new-${++keySeq}`;

function labelFor(type: string): string {
  return SECTION_LABELS[type] ?? type;
}

interface RowProps {
  item: DraftItem;
  index: number;
  draft: Draft;
  disabled: boolean;
  onMove: (from: number, to: number) => void;
  onToggle: (key: string) => void;
  onDuplicate: (key: string) => void;
  onRemove: (key: string) => void;
}

function Row({
  item,
  index,
  draft,
  disabled,
  onMove,
  onToggle,
  onDuplicate,
  onRemove,
}: RowProps) {
  const isHero = item.section === "hero";
  const dragDisabled = disabled || isHero;
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.key, disabled: dragDisabled });
  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };
  const name = labelFor(item.section);
  const locked = isLocked(item);
  const btn =
    "rounded border border-slate-200 px-2 py-1 text-xs text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <li
      ref={setNodeRef}
      style={style}
      data-testid={`layout-row-${item.key}`}
      className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...(dragDisabled ? {} : { ...listeners, ...attributes })}
        disabled={dragDisabled}
        aria-label={`Drag ${name} to reorder`}
        className="cursor-grab px-1 text-slate-400 hover:text-slate-700 disabled:cursor-not-allowed disabled:opacity-30"
      >
        ⋮⋮
      </button>
      <span className="w-6 text-center text-xs text-slate-400">
        {index + 1}
      </span>
      <span
        className={`flex-1 text-sm font-medium ${item.enabled ? "text-slate-800" : "text-slate-400 line-through"}`}
      >
        {name}
        {item.kind !== "keep" && (
          <span className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-600">
            new
          </span>
        )}
        {locked && (
          <span className="ml-2 text-[10px] uppercase text-slate-400">
            required
          </span>
        )}
      </span>
      <button
        type="button"
        className={btn}
        disabled={disabled || !canMove(draft, index, index - 1)}
        onClick={() => onMove(index, index - 1)}
        aria-label={`Move ${name} up`}
      >
        ↑
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled || !canMove(draft, index, index + 1)}
        onClick={() => onMove(index, index + 1)}
        aria-label={`Move ${name} down`}
      >
        ↓
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled || locked || item.kind === "add"}
        onClick={() => onToggle(item.key)}
        aria-pressed={item.enabled}
        aria-label={`${item.enabled ? "Hide" : "Show"} ${name}`}
      >
        {item.enabled ? "Hide" : "Show"}
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled || !canAddType(draft, item.section)}
        onClick={() => onDuplicate(item.key)}
        aria-label={`Duplicate ${name}`}
      >
        Duplicate
      </button>
      <button
        type="button"
        className={btn}
        disabled={disabled || !canRemove(item)}
        onClick={() => onRemove(item.key)}
        aria-label={`Remove ${name}`}
        title={
          canRemove(item)
            ? undefined
            : "Required and original sections can be hidden or kept, not removed"
        }
      >
        Remove
      </button>
    </li>
  );
}

export function LayoutTab({
  reviewToken,
  variantIndex,
  sections,
  locked = false,
}: LayoutTabProps) {
  const router = useRouter();
  const dndId = useId();
  const initial = sections ? draftFromSections(sections) : null;
  const [saved, setSaved] = useState<Draft | null>(initial);
  const [draft, setDraft] = useState<Draft | null>(initial);
  const [message, setMessage] = useState<{
    kind: "error" | "ok";
    text: string;
  } | null>(null);
  const [pending, setPending] = useState(false);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  if (variantIndex == null) {
    return (
      <Notice>Choose a design first, then you can arrange its sections.</Notice>
    );
  }
  if (!draft || !saved) {
    return (
      <Notice>
        Layout changes are not available for this site yet. Please contact
        support.
      </Notice>
    );
  }

  const disabled = locked || pending;
  const dirty = isDirty(draft, saved);

  const update = (next: Draft) => {
    setMessage(null);
    setDraft(next);
  };

  function onDragEnd(e: DragEndEvent) {
    if (!draft || !e.over || e.active.id === e.over.id) return;
    const from = draft.findIndex((d) => d.key === e.active.id);
    const to = draft.findIndex((d) => d.key === e.over!.id);
    update(moveItem(draft, from, to));
  }

  async function save() {
    if (!draft || pending) return;
    const request = draftToRequest(draft);
    setPending(true);
    try {
      const res = await applyLayoutChange({
        reviewToken,
        variantIndex: variantIndex as number,
        layout: request,
      });
      if (!res.success || !res.data) {
        setMessage({
          kind: "error",
          text: res.error ?? "Could not save the layout.",
        });
        return;
      }
      const next = draftFromSections(
        res.data.sections as Pick<
          SectionConfig,
          "id" | "section" | "enabled"
        >[],
      );
      if (next) {
        setSaved(next);
        setDraft(next);
      }
      setMessage({
        kind: "ok",
        text: res.data.changed ? "Layout saved." : "No changes to save.",
      });
      router.refresh();
    } catch {
      setMessage({ kind: "error", text: "Could not save the layout." });
    } finally {
      setPending(false);
    }
  }

  const addable = SECTION_LIBRARY.filter((e) =>
    ADDABLE_SECTIONS.includes(e.section),
  );

  return (
    <div
      data-testid="layout-tab"
      className="mx-auto flex w-full max-w-3xl flex-col gap-6 overflow-y-auto p-4 sm:p-6"
    >
      <div>
        <h2 className="text-lg font-semibold text-slate-900">Page layout</h2>
        <p className="mt-1 text-sm text-slate-500">
          Drag sections, or use the arrows, to change their order. Your Hero
          stays first, and Services and Booking always stay on.
        </p>
      </div>

      <DndContext
        id={dndId}
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={onDragEnd}
      >
        <SortableContext
          items={draft.map((d) => d.key)}
          strategy={verticalListSortingStrategy}
        >
          <ul className="flex flex-col gap-2" aria-label="Sections">
            {draft.map((item, i) => (
              <Row
                key={item.key}
                item={item}
                index={i}
                draft={draft}
                disabled={disabled}
                onMove={(from, to) => update(moveItem(draft, from, to))}
                onToggle={(k) => update(toggleItem(draft, k))}
                onDuplicate={(k) => update(duplicateItem(draft, k, newKey()))}
                onRemove={(k) => update(removeItem(draft, k))}
              />
            ))}
          </ul>
        </SortableContext>
      </DndContext>

      <section aria-label="Add a section">
        <h3 className="text-sm font-semibold text-slate-800">Add a section</h3>
        <ul className="mt-2 grid gap-2 sm:grid-cols-2">
          {addable.map((entry) => {
            const can = canAddType(draft, entry.section);
            return (
              <li key={entry.section}>
                <button
                  type="button"
                  disabled={disabled || !can}
                  onClick={() =>
                    update(addItem(draft, entry.section, newKey()))
                  }
                  data-testid={`layout-add-${entry.section}`}
                  className="w-full rounded-lg border border-slate-200 p-3 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span className="block text-sm font-medium text-slate-800">
                    {entry.label}
                  </span>
                  <span className="block text-xs text-slate-500">
                    {can ? entry.description : "Limit reached"}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <div className="sticky bottom-0 flex items-center gap-3 border-t border-slate-200 bg-white py-3">
        <button
          type="button"
          onClick={save}
          disabled={disabled || !dirty}
          data-testid="layout-save"
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {pending ? "Saving…" : "Save layout"}
        </button>
        <button
          type="button"
          onClick={() => update(saved)}
          disabled={disabled || !dirty}
          className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-slate-50 disabled:opacity-40"
        >
          Discard changes
        </button>
        {message && (
          <span
            role={message.kind === "error" ? "alert" : "status"}
            className={`text-sm ${message.kind === "error" ? "text-red-600" : "text-emerald-600"}`}
          >
            {message.text}
          </span>
        )}
      </div>
      {locked && (
        <p className="text-xs text-slate-500">
          Your site has been approved, so the layout is locked.
        </p>
      )}
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-sm text-slate-500">
      {children}
    </div>
  );
}
