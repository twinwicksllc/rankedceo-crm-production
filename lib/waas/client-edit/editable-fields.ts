// =============================================================================
// lib/waas/client-edit/editable-fields.ts
// Introspects a variant's sections_json and returns a flat, ordered list of
// EditableField descriptors the navigator UI renders.
//
// Mirrors the allowlist defined in content-paths.ts — only surfaces fields
// the client is actually allowed to edit.
// =============================================================================

import type { SectionConfig, SectionId } from "@/lib/waas/templates/types";
import {
  MAX_REVIEWS,
  OWNER_GOOGLE_COUNT_KEY,
  OWNER_GOOGLE_RATING_KEY,
  OWNER_REVIEWS_KEY,
  REVIEW_LIMITS,
} from "@/lib/waas/reviews";
import {
  SECTION_ID_PATTERN,
  isValidSectionId,
} from "@/lib/waas/sections/section-ids";
import { getContentPack } from "@/lib/waas/content-packs";
import {
  LEGACY_BENTO_OPERATING_HOURS_DEFAULTS,
  LEGACY_BENTO_SERVICE_AREA_DEFAULTS,
} from "@/lib/waas/templates/registry";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type EditableFieldKind =
  | "text" // single-line
  | "long_text" // multi-line / textarea
  | "color" // color picker
  | "image" // image swap (upload zone + URL fallback)
  | "toggle" // section on/off switch (inline — no modal)
  | "font" // font family picker (Phase 7.1)
  | "number" // numeric input with optional min/max (config fields)
  | "select" // fixed set of string options (config fields, e.g. visualDirection)
  | "boolean" // true/false switch rendered inside the modal (config fields)
  | "string_list"; // comma-separated string list (config fields, e.g. brands)

/**
 * Describes a single option for a `select`-kind config field.
 */
export interface SelectOption {
  value: string;
  label: string;
}

export interface EditableField {
  /** Stable id for React keys */
  id: string;
  /** JSONPath used by updateClientVariantContent / updateClientBrandConfig */
  path: string;
  /** User-facing label */
  label: string;
  /** Current value (always a string for editor UI purposes) */
  value: string;
  /** Which input kind to render */
  kind: EditableFieldKind;
  /** Grouping label for the navigator */
  group: string;
  /** Scope — section-scoped or brand-wide */
  scope: "section" | "brand";
  /** Optional — section id when scope = 'section' */
  sectionId?: SectionId;
  /** Optional — the section's stable id (absent until the id backfill has run) */
  sectionRef?: string;
  /** Optional — the section's index in the stored sections_json array (same N as `sections[N]` in `path`) */
  sectionOrder?: number;
  /** Soft character-count hint for the input */
  maxLength?: number;
  /** Minimum value — used by `number`-kind config fields */
  min?: number;
  /** Maximum value — used by `number`-kind config fields */
  max?: number;
  /** Fixed option list — used by `select`-kind config fields */
  options?: SelectOption[];
  /** Optional helper text shown under the field label in the editor UI */
  helpText?: string;
}

export interface BrandConfigLike {
  business_name?: string;
  tagline?: string | null;
  logo_url?: string | null;
  hero_image_url?: string | null; // Phase 7.2
  operating_hours?: string | null;
  business_hours?: string | null;
  hours?: string | null;
  service_area?: string | null;
  intake_profile?: {
    operating_hours?: string | null;
    business_hours?: string | null;
    hours?: string | null;
  };
  seo?: {
    service_area?: string | null;
  };
  fonts?: {
    heading?: string | null;
    body?: string | null;
  };
  colors?: {
    primary?: string;
    secondary?: string;
    accent?: string;
    background?: string;
    text?: string;
  };
  contact?: {
    phone?: string | null;
    email?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
    zip?: string | null;
    hours?: string | null;
    business_hours?: string | null;
    operating_hours?: string | null;
    service_area?: string | null;
  };
  social?: {
    facebook?: string | null;
    instagram?: string | null;
    google?: string | null;
    yelp?: string | null;
  };
}

// ---------------------------------------------------------------------------
// Section-level label map (friendly names for the navigator groups)
// ---------------------------------------------------------------------------

export const SECTION_LABELS: Record<string, string> = {
  hero: "Hero",
  "answer-first-aeo": "Answer-First AEO",
  "bento-emergency": "Bento Emergency",
  services: "Services",
  trust: "Trust Badges",
  financing: "Financing",
  booking: "Booking",
  reviews: "Reviews",
  about: "About",
  faq: "FAQ",
  "how-it-works": "How It Works",
  gallery: "Photo Gallery", // Phase 7.3
};

// Sections the client cannot toggle off (always required)
const REQUIRED_SECTION_IDS = new Set<string>(["hero", "services", "booking"]);

function sectionLabel(id: string, order: number): string {
  const base = SECTION_LABELS[id] ?? id;
  return `${order + 1}. ${base}`;
}

/**
 * How an edit path and field id refer to a section. A section with a stable id
 * is addressed by it (`sections[id=services-k3f9]`), which stays correct after
 * reordering. Before the id backfill we fall back to the array index.
 */
function sectionRef(
  section: SectionConfig,
  index: number,
): { pathRef: string; keyRef: string } {
  return isValidSectionId(section.id)
    ? { pathRef: `id=${section.id}`, keyRef: `id-${section.id}` }
    : { pathRef: String(index), keyRef: String(index) };
}

// ---------------------------------------------------------------------------
// Leaf-field configs per section id
// ---------------------------------------------------------------------------

type LeafDef = {
  key: string;
  label: string;
  kind: EditableFieldKind;
  maxLength?: number;
};

const SECTION_LEAF_FIELDS: Partial<Record<SectionId, LeafDef[]>> = {
  hero: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
    {
      key: "primaryCtaLabel",
      label: "Primary CTA",
      kind: "text",
      maxLength: 40,
    },
    {
      key: "secondaryCtaLabel",
      label: "Secondary CTA",
      kind: "text",
      maxLength: 40,
    },
    {
      key: "locationBadge",
      label: "Location Badge",
      kind: "text",
      maxLength: 80,
    },
  ],
  "answer-first-aeo": [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    { key: "intro", label: "Intro", kind: "long_text", maxLength: 300 },
  ],
  "bento-emergency": [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
    { key: "bottomCtaText", label: "Bottom CTA", kind: "text", maxLength: 60 },
  ],
  services: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
    { key: "bottomCtaText", label: "Bottom CTA", kind: "text", maxLength: 60 },
  ],
  trust: [
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
  ],
  about: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    { key: "body", label: "Body", kind: "long_text", maxLength: 800 },
  ],
  faq: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    { key: "intro", label: "Intro", kind: "long_text", maxLength: 300 },
  ],
  "how-it-works": [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    { key: "intro", label: "Intro", kind: "long_text", maxLength: 300 },
  ],
  booking: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
    {
      key: "primaryCtaLabel",
      label: "Primary CTA",
      kind: "text",
      maxLength: 40,
    },
  ],
  reviews: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
    {
      key: "subheadline",
      label: "Subheadline",
      kind: "long_text",
      maxLength: 240,
    },
  ],
  gallery: [
    { key: "eyebrow", label: "Eyebrow", kind: "text", maxLength: 60 },
    { key: "headline", label: "Headline", kind: "text", maxLength: 120 },
  ],
};

// ---------------------------------------------------------------------------
// Config-field definitions per section id (Phase 8.6 — audit finding 2.1)
//
// These read/write `sections[N].config.<key>` rather than `content.<key>`.
// Unlike content fields, config fields drive real runtime behavior
// (dispatch fee, response window, max Q&A cards, FAQPage JSON-LD toggle,
// visual preset selection) and were previously only changeable via a raw
// DB edit. Exposing them here — alongside a matching allow-list entry in
// content-paths.ts — makes them editable from the client/admin editor UI.
// ---------------------------------------------------------------------------

type ConfigFieldDef = {
  key: string;
  label: string;
  kind: EditableFieldKind;
  /** Default shown when the config key is absent from the variant's JSON. */
  defaultValue: string;
  min?: number;
  max?: number;
  options?: SelectOption[];
  helpText?: string;
};

const VISUAL_DIRECTION_OPTIONS: SelectOption[] = [
  { value: "signal", label: "Signal (red/teal, urgent)" },
  { value: "calm", label: "Calm (blue, reassuring)" },
  { value: "warm", label: "Warm (amber/orange)" },
  { value: "premium", label: "Premium (violet/slate)" },
  { value: "showcase", label: "Showcase (green, fresh)" },
];

const SECTION_CONFIG_FIELDS: Partial<Record<SectionId, ConfigFieldDef[]>> = {
  "bento-emergency": [
    {
      key: "responseMinutes",
      label: "Response Window (minutes)",
      kind: "number",
      defaultValue: "",
      min: 1,
      max: 999,
      helpText:
        "Optional. Estimated dispatch response time in minutes. Leave blank to show 'Call for current availability'.",
    },
    {
      key: "dispatchFee",
      label: "Dispatch Fee ($)",
      kind: "number",
      defaultValue: "",
      min: 0,
      max: 9999,
      helpText:
        "Optional. Flat dispatch/trip fee ($). Leave blank to show 'Upfront pricing — call for details'.",
    },
    {
      key: "visualDirection",
      label: "Visual Style",
      kind: "select",
      defaultValue: "signal",
      options: VISUAL_DIRECTION_OPTIONS,
      helpText: "Color/atmosphere preset for the Bento Emergency grid.",
    },
    {
      key: "emergencyLabel",
      label: "Emergency Mode Label",
      kind: "text",
      defaultValue: "Emergency Mode ON",
      helpText: "Label shown when the emergency toggle is switched on.",
    },
    {
      key: "standardLabel",
      label: "Standard Mode Label",
      kind: "text",
      defaultValue: "Standard Dispatch",
      helpText: "Label shown when the emergency toggle is switched off.",
    },
    {
      key: "operatingHours",
      label: "Operating Hours",
      kind: "text",
      defaultValue: "",
      helpText:
        "Your operating hours (e.g. Mon-Fri 8AM-6PM, Sat 9AM-2PM). Leave blank to show 'Call for current availability'.",
    },
    {
      key: "serviceArea",
      label: "Service Area",
      kind: "text",
      defaultValue: "",
      helpText:
        "Cities, counties, or neighborhoods you serve. Leave blank to fall back to your business location.",
    },
    {
      key: "brands",
      label: "Brands Serviced",
      kind: "string_list",
      defaultValue: "",
      helpText:
        "Optional. Comma-separated list of brand names shown as trust chips. Leave blank to hide.",
    },
  ],
  // B5: the lead form inside the booking section. Stored in config so these
  // reuse the existing boolean/text/list editing; see lib/waas/booking-form-config.ts.
  booking: [
    {
      key: "formEnabled",
      label: "Show Contact Form",
      kind: "boolean",
      defaultValue: "true",
      helpText:
        "Lets visitors send you a message from your website. Messages are emailed to you and listed under Leads.",
    },
    {
      key: "formHeading",
      label: "Contact Form Heading",
      kind: "text",
      defaultValue: "Send us a message",
    },
    {
      key: "formButtonLabel",
      label: "Contact Form Button",
      kind: "text",
      defaultValue: "Send message",
    },
    {
      key: "formSuccessMessage",
      label: "Contact Form Thank-You Message",
      kind: "text",
      defaultValue: "Thanks! We got your message and will be in touch shortly.",
      helpText: "Shown to the visitor after they send a message.",
    },
    {
      key: "formServices",
      label: "Contact Form Service Choices",
      kind: "string_list",
      defaultValue: "",
      helpText:
        "Optional. Comma-separated services (up to 8) shown as a drop-down. Leave blank to hide it.",
    },
  ],
  "answer-first-aeo": [
    {
      key: "maxItems",
      label: "Max Q&A Cards",
      kind: "number",
      defaultValue: "6",
      min: 1,
      max: 20,
      helpText: "Maximum number of answer-first Q&A cards to display.",
    },
    {
      key: "maxAnswerWords",
      label: "Max Words Per Answer",
      kind: "number",
      defaultValue: "70",
      min: 20,
      max: 300,
      helpText: "Answers longer than this are truncated for scannability.",
    },
    {
      key: "includeJsonLd",
      label: "Emit FAQPage Structured Data",
      kind: "boolean",
      defaultValue: "true",
      helpText:
        "Turn off if this page already has FAQ schema elsewhere, to avoid duplicate FAQPage JSON-LD.",
    },
  ],
};

// Array-of-objects fields per section (items / steps / badges / faq items)
const SECTION_ARRAY_FIELDS: Partial<
  Record<
    SectionId,
    {
      arrayKey: string;
      itemLabel: (index: number) => string;
      leafs: LeafDef[];
    }
  >
> = {
  "answer-first-aeo": {
    arrayKey: "items",
    itemLabel: (i) => `Q&A Card ${i + 1}`,
    leafs: [
      { key: "question", label: "Question", kind: "text", maxLength: 180 },
      { key: "answer", label: "Answer", kind: "long_text", maxLength: 600 },
      {
        key: "sourceLabel",
        label: "Source Label",
        kind: "text",
        maxLength: 80,
      },
      {
        key: "lastUpdated",
        label: "Last Updated",
        kind: "text",
        maxLength: 40,
      },
    ],
  },
  "bento-emergency": {
    arrayKey: "items",
    itemLabel: (i) => `Bento Card ${i + 1}`,
    leafs: [
      { key: "title", label: "Title", kind: "text", maxLength: 80 },
      {
        key: "description",
        label: "Description",
        kind: "long_text",
        maxLength: 240,
      },
      { key: "icon", label: "Icon Label", kind: "text", maxLength: 40 },
    ],
  },
  services: {
    arrayKey: "items",
    itemLabel: (i) => `Service ${i + 1}`,
    leafs: [
      { key: "title", label: "Title", kind: "text", maxLength: 80 },
      {
        key: "description",
        label: "Description",
        kind: "long_text",
        maxLength: 240,
      },
    ],
  },
  trust: {
    arrayKey: "badges",
    itemLabel: (i) => `Badge ${i + 1}`,
    leafs: [
      { key: "label", label: "Label", kind: "text", maxLength: 40 },
      { key: "sub", label: "Sub", kind: "text", maxLength: 60 },
    ],
  },
  faq: {
    arrayKey: "items",
    itemLabel: (i) => `Question ${i + 1}`,
    leafs: [
      { key: "question", label: "Question", kind: "text", maxLength: 160 },
      { key: "answer", label: "Answer", kind: "long_text", maxLength: 600 },
    ],
  },
  "how-it-works": {
    arrayKey: "steps",
    itemLabel: (i) => `Step ${i + 1}`,
    leafs: [
      { key: "title", label: "Title", kind: "text", maxLength: 80 },
      {
        key: "description",
        label: "Description",
        kind: "long_text",
        maxLength: 240,
      },
    ],
  },
  // Phase 7.3: Gallery photo slots
  gallery: {
    arrayKey: "items",
    itemLabel: (i) => `Photo ${i + 1}`,
    leafs: [
      { key: "image_url", label: "Photo", kind: "image" },
      { key: "caption", label: "Caption", kind: "text", maxLength: 120 },
    ],
  },
};

// ---------------------------------------------------------------------------
// Reviews section: owner-entered review slots + Google aggregate.
// Unlike other array fields these are always surfaced (see fieldsForSection):
// the stored array starts empty and the editor has no "add item" control.
// Rating is a `select` (not `number`) so a blank choice stays "" and clears
// the slot instead of being coerced to 0.
// ---------------------------------------------------------------------------

const REVIEW_RATING_OPTIONS: SelectOption[] = [
  { value: "", label: "— (not set)" },
  { value: "5", label: "5 stars" },
  { value: "4", label: "4 stars" },
  { value: "3", label: "3 stars" },
  { value: "2", label: "2 stars" },
  { value: "1", label: "1 star" },
];

function fieldsForReviews(
  content: Record<string, unknown>,
  ctx: {
    keyRef: string;
    pathRef: string;
    group: string;
    sid: SectionId;
    order: number;
    refId: string | undefined;
  },
): EditableField[] {
  const out: EditableField[] = [];
  const base = {
    group: ctx.group,
    scope: "section" as const,
    sectionId: ctx.sid,
    sectionOrder: ctx.order,
    sectionRef: ctx.refId,
  };
  const str = (v: unknown) => (v == null ? "" : String(v));

  out.push({
    ...base,
    id: `sec-${ctx.keyRef}-ownerGoogleRating`,
    path: `sections[${ctx.pathRef}].content.${OWNER_GOOGLE_RATING_KEY}`,
    label: "Google rating (e.g. 4.8)",
    value: str(content[OWNER_GOOGLE_RATING_KEY]),
    kind: "text",
    maxLength: 4,
    helpText:
      "Copy this from your Google Business Profile. The rating badge only shows when BOTH the rating and the review count are filled in.",
  });
  out.push({
    ...base,
    id: `sec-${ctx.keyRef}-ownerGoogleReviewCount`,
    path: `sections[${ctx.pathRef}].content.${OWNER_GOOGLE_COUNT_KEY}`,
    label: "Google review count (e.g. 37)",
    value: str(content[OWNER_GOOGLE_COUNT_KEY]),
    kind: "text",
    maxLength: 7,
    helpText: "Whole number, copied from your Google Business Profile.",
  });

  const list = Array.isArray(content[OWNER_REVIEWS_KEY])
    ? content[OWNER_REVIEWS_KEY]
    : [];
  for (let i = 0; i < MAX_REVIEWS; i++) {
    const raw = list[i];
    const item =
      raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const itemPath = `sections[${ctx.pathRef}].content.${OWNER_REVIEWS_KEY}[${i}]`;
    const itemId = `sec-${ctx.keyRef}-reviews-${i}`;
    const label = `Review ${i + 1}`;
    out.push(
      {
        ...base,
        id: `${itemId}-author`,
        path: `${itemPath}.author`,
        label: `${label} — Customer name`,
        value: str(item.author),
        kind: "text",
        maxLength: REVIEW_LIMITS.author,
        helpText:
          i === 0
            ? "Only add reviews from real customers, with their permission. A review needs a name, text, and star rating to appear."
            : undefined,
      },
      {
        ...base,
        id: `${itemId}-rating`,
        path: `${itemPath}.rating`,
        label: `${label} — Stars`,
        value: str(item.rating),
        kind: "select",
        options: REVIEW_RATING_OPTIONS,
      },
      {
        ...base,
        id: `${itemId}-text`,
        path: `${itemPath}.text`,
        label: `${label} — Review text`,
        value: str(item.text),
        kind: "long_text",
        maxLength: REVIEW_LIMITS.text,
      },
      {
        ...base,
        id: `${itemId}-date`,
        path: `${itemPath}.date`,
        label: `${label} — Date (optional)`,
        value: str(item.date),
        kind: "text",
        maxLength: REVIEW_LIMITS.date,
      },
    );
  }
  return out;
}

// ---------------------------------------------------------------------------
// Trade- and tenant-aware defaults for Bento Emergency config fields.
// Never fabricates responseMinutes, dispatchFee, or brands.
// ---------------------------------------------------------------------------

export interface BentoConfigDefaultsContext {
  primaryTrade?: string | null;
  operatingHours?: string | null;
  serviceArea?: string | null;
  targetLocation?: string | null;
  brandConfig?: BrandConfigLike;
}

/**
 * Explicit trade-correct brand suggestions (JOB-007).
 * Available as an opt-in suggestion source only — NEVER pre-filled into
 * editable field values, persisted to stored config, or rendered unless
 * explicitly entered by the tenant (JOB-010 / JOB-012).
 */
export function getSuggestedBentoBrands(
  primaryTrade?: string | null,
): string[] {
  const trade = primaryTrade?.trim();
  if (!trade) return [];
  return [...(getContentPack(trade)?.defaultBrands ?? [])];
}

function firstNonEmptyString(
  ...candidates: Array<string | null | undefined>
): string {
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return "";
}

function formatBrandCityState(brand?: BrandConfigLike): string {
  const city = brand?.contact?.city?.trim() ?? "";
  const state = brand?.contact?.state?.trim() ?? "";
  if (city && state) return `${city}, ${state}`;
  return city || state;
}

export function getBentoConfigDefaults(
  context?: BentoConfigDefaultsContext,
): Record<string, string> {
  const brand = context?.brandConfig;
  const operatingHours = firstNonEmptyString(
    context?.operatingHours,
    brand?.operating_hours,
    brand?.business_hours,
    brand?.hours,
    brand?.contact?.operating_hours,
    brand?.contact?.business_hours,
    brand?.contact?.hours,
    brand?.intake_profile?.operating_hours,
    brand?.intake_profile?.business_hours,
    brand?.intake_profile?.hours,
  );
  const serviceArea = firstNonEmptyString(
    context?.serviceArea,
    brand?.service_area,
    brand?.seo?.service_area,
    brand?.contact?.service_area,
    context?.targetLocation,
    formatBrandCityState(brand),
  );

  return {
    responseMinutes: "",
    dispatchFee: "",
    operatingHours,
    serviceArea,
    brands: "",
  };
}

// ---------------------------------------------------------------------------
// Build editable fields for a single section
// ---------------------------------------------------------------------------

/**
 * `index` is the section's position in the STORED sections_json array. Edit
 * paths (`sections[index]...`) are applied to that array, so they must use the
 * array index, never `section.order` (which is 1-based in generated data and
 * can have gaps). `position` is the 0-based display position after sorting by
 * `order`; it is only used for the "1. Hero" label.
 */
function fieldsForSection(
  section: SectionConfig,
  index: number,
  position: number,
  bentoDefaults?: Record<string, string>,
): EditableField[] {
  const out: EditableField[] = [];
  const order = index; // array index; reported as `sectionOrder`
  const { pathRef, keyRef } = sectionRef(section, index);
  const refId = isValidSectionId(section.id) ? section.id : undefined;
  const sid = section.section;
  const group = sectionLabel(sid, position);
  const content = (section.content ?? {}) as Record<string, unknown>;

  // Leaf scalar fields
  const leafs = SECTION_LEAF_FIELDS[sid] ?? [];
  for (const leaf of leafs) {
    const current = content[leaf.key];
    if (current === undefined) continue; // only surface fields the variant populated
    out.push({
      id: `sec-${keyRef}-${leaf.key}`,
      path: `sections[${pathRef}].content.${leaf.key}`,
      label: leaf.label,
      value: current == null ? "" : String(current),
      kind: leaf.kind,
      group,
      scope: "section",
      sectionId: sid,
      sectionOrder: order,
      sectionRef: refId,
      maxLength: leaf.maxLength,
    });
  }

  // Owner-entered reviews: always surface every slot (even empty ones) so the
  // owner can add a first review. Nothing here is ever generated.
  if (sid === "reviews") {
    out.push(
      ...fieldsForReviews(content, {
        keyRef,
        pathRef,
        group,
        sid,
        order,
        refId,
      }),
    );
  }

  // Config fields (Phase 8.6) — these drive runtime behavior, not display
  // copy, so unlike content leafs we always surface them (using the same
  // default the section component itself falls back to) rather than hiding
  // unset keys. This keeps the editor's displayed value in sync with what
  // actually renders on the live site.
  const configDefs = SECTION_CONFIG_FIELDS[sid] ?? [];
  const config = (section.config ?? {}) as Record<string, unknown>;
  for (const def of configDefs) {
    const current = config[def.key];
    const resolvedDefault =
      sid === "bento-emergency" && bentoDefaults && def.key in bentoDefaults
        ? bentoDefaults[def.key]
        : def.defaultValue;

    let value: string;
    if (current === undefined || current === null) {
      value = resolvedDefault;
    } else if (Array.isArray(current)) {
      value = current.join(", ");
    } else {
      const asString = String(current);
      const trimmed = asString.trim();
      if (
        sid === "bento-emergency" &&
        def.key === "operatingHours" &&
        (trimmed === "" || LEGACY_BENTO_OPERATING_HOURS_DEFAULTS.has(trimmed))
      ) {
        value = resolvedDefault;
      } else if (
        sid === "bento-emergency" &&
        def.key === "serviceArea" &&
        (trimmed === "" || LEGACY_BENTO_SERVICE_AREA_DEFAULTS.has(trimmed))
      ) {
        value = resolvedDefault;
      } else {
        value = asString;
      }
    }
    out.push({
      id: `sec-${keyRef}-config-${def.key}`,
      path: `sections[${pathRef}].config.${def.key}`,
      label: def.label,
      value,
      kind: def.kind,
      group,
      scope: "section",
      sectionId: sid,
      sectionOrder: order,
      sectionRef: refId,
      min: def.min,
      max: def.max,
      options: def.options,
      helpText: def.helpText,
    });
  }

  // Array-of-objects fields
  const arrayDef = SECTION_ARRAY_FIELDS[sid];
  if (arrayDef) {
    const arr = content[arrayDef.arrayKey];
    if (Array.isArray(arr)) {
      arr.forEach((item, i) => {
        if (!item || typeof item !== "object") return;
        const itemObj = item as Record<string, unknown>;
        for (const leaf of arrayDef.leafs) {
          const current = itemObj[leaf.key];
          if (current === undefined) continue;
          out.push({
            id: `sec-${keyRef}-${arrayDef.arrayKey}-${i}-${leaf.key}`,
            path: `sections[${pathRef}].content.${arrayDef.arrayKey}[${i}].${leaf.key}`,
            label: `${arrayDef.itemLabel(i)} — ${leaf.label}`,
            value: current == null ? "" : String(current),
            kind: leaf.kind,
            group,
            scope: "section",
            sectionId: sid,
            sectionOrder: order,
            sectionRef: refId,
            maxLength: leaf.maxLength,
          });
        }

        // answer-first-aeo items can include keyFacts: string[]
        if (sid === "answer-first-aeo") {
          const keyFacts = itemObj["keyFacts"];
          if (Array.isArray(keyFacts)) {
            keyFacts.forEach((fact, factIndex) => {
              out.push({
                id: `sec-${keyRef}-${arrayDef.arrayKey}-${i}-keyFacts-${factIndex}`,
                path: `sections[${pathRef}].content.${arrayDef.arrayKey}[${i}].keyFacts[${factIndex}]`,
                label: `${arrayDef.itemLabel(i)} — Key Fact ${factIndex + 1}`,
                value: fact == null ? "" : String(fact),
                kind: "text",
                group,
                scope: "section",
                sectionId: sid,
                sectionOrder: order,
                sectionRef: refId,
                maxLength: 140,
              });
            });
          }
        }
      });
    }
  }

  // About.highlights (string array)
  if (sid === "about") {
    const highlights = content["highlights"];
    if (Array.isArray(highlights)) {
      highlights.forEach((h, i) => {
        out.push({
          id: `sec-${keyRef}-highlights-${i}`,
          path: `sections[${pathRef}].content.highlights[${i}]`,
          label: `Highlight ${i + 1}`,
          value: h == null ? "" : String(h),
          kind: "text",
          group,
          scope: "section",
          sectionId: sid,
          sectionOrder: order,
          sectionRef: refId,
          maxLength: 120,
        });
      });
    }
  }

  return out;
}

// ---------------------------------------------------------------------------
// Build editable brand-config fields
// ---------------------------------------------------------------------------

function fieldsForBrandConfig(brand: BrandConfigLike): EditableField[] {
  const out: EditableField[] = [];
  const group = "Business Info";

  const push = (
    id: string,
    path: string,
    label: string,
    value: unknown,
    kind: EditableFieldKind,
    maxLength?: number,
  ) => {
    out.push({
      id,
      path,
      label,
      value: value == null ? "" : String(value),
      kind,
      group,
      scope: "brand",
      maxLength,
    });
  };

  push(
    "brand-business-name",
    "brand_config.business_name",
    "Business Name",
    brand.business_name,
    "text",
    80,
  );
  push(
    "brand-tagline",
    "brand_config.tagline",
    "Tagline",
    brand.tagline,
    "text",
    120,
  );

  if (brand.logo_url !== undefined) {
    push(
      "brand-logo",
      "brand_config.logo_url",
      "Logo URL",
      brand.logo_url,
      "image",
    );
  }

  // Phase 7.2: Hero background image
  if (brand.hero_image_url !== undefined) {
    push(
      "brand-hero-image",
      "brand_config.hero_image_url",
      "Hero Background Photo",
      brand.hero_image_url,
      "image",
    );
  }

  const g = "Brand Colors";
  const c = brand.colors ?? {};
  out.push(
    {
      id: "brand-color-primary",
      path: "brand_config.colors.primary",
      label: "Primary Color",
      value: c.primary ?? "#2563EB",
      kind: "color",
      group: g,
      scope: "brand",
    },
    {
      id: "brand-color-secondary",
      path: "brand_config.colors.secondary",
      label: "Secondary Color",
      value: c.secondary ?? "#1E40AF",
      kind: "color",
      group: g,
      scope: "brand",
    },
    {
      id: "brand-color-accent",
      path: "brand_config.colors.accent",
      label: "Accent Color",
      value: c.accent ?? "#F59E0B",
      kind: "color",
      group: g,
      scope: "brand",
    },
  );

  // Phase 7.1: Font family pickers
  const fg = "Fonts";
  const f = brand.fonts ?? {};
  out.push(
    {
      id: "brand-font-heading",
      path: "brand_config.fonts.heading",
      label: "Heading Font",
      value: f.heading ?? "Inter",
      kind: "font",
      group: fg,
      scope: "brand",
    },
    {
      id: "brand-font-body",
      path: "brand_config.fonts.body",
      label: "Body Font",
      value: f.body ?? "Inter",
      kind: "font",
      group: fg,
      scope: "brand",
    },
  );

  const cg = "Contact";
  const ct = brand.contact ?? {};
  out.push(
    {
      id: "brand-contact-phone",
      path: "brand_config.contact.phone",
      label: "Phone",
      value: ct.phone ?? "",
      kind: "text",
      group: cg,
      scope: "brand",
      maxLength: 40,
    },
    {
      id: "brand-contact-email",
      path: "brand_config.contact.email",
      label: "Email",
      value: ct.email ?? "",
      kind: "text",
      group: cg,
      scope: "brand",
      maxLength: 120,
    },
    {
      id: "brand-contact-address",
      path: "brand_config.contact.address",
      label: "Address",
      value: ct.address ?? "",
      kind: "text",
      group: cg,
      scope: "brand",
      maxLength: 200,
    },
  );

  return out;
}

// ---------------------------------------------------------------------------
// Public: build the full field list for the editor navigator
// ---------------------------------------------------------------------------

export interface BuildEditableFieldsInput {
  sections: SectionConfig[];
  brandConfig: BrandConfigLike;
  primaryTrade?: string | null;
  operatingHours?: string | null;
  serviceArea?: string | null;
  targetLocation?: string | null;
}

export function buildEditableFields(
  input: BuildEditableFieldsInput,
): EditableField[] {
  const out: EditableField[] = [];
  const bentoDefaults = getBentoConfigDefaults({
    primaryTrade: input.primaryTrade,
    operatingHours: input.operatingHours,
    serviceArea: input.serviceArea,
    targetLocation: input.targetLocation,
    brandConfig: input.brandConfig,
  });

  // ---- Section visibility toggles (first group — always at the top) ----
  // Keep each section's index in the stored array: edit paths address that
  // array, while `order` only decides display order.
  const allSections = input.sections
    .map((section, index) => ({ section, index }))
    .filter((entry) => Boolean(entry.section))
    .sort(
      (a, b) =>
        (a.section.order ?? 0) - (b.section.order ?? 0) || a.index - b.index,
    );
  for (const { section, index } of allSections) {
    const sid = section.section;
    const order = index;
    const { pathRef, keyRef } = sectionRef(section, index);
    const refId = isValidSectionId(section.id) ? section.id : undefined;
    const label = SECTION_LABELS[sid] ?? sid;
    const isReq = REQUIRED_SECTION_IDS.has(sid);

    out.push({
      id: `sec-${keyRef}-enabled`,
      path: `sections[${pathRef}].enabled`,
      label: `${label}`,
      value: String(section.enabled !== false),
      kind: "toggle",
      group: "Sections on your site",
      scope: "section",
      sectionId: sid,
      sectionOrder: order,
      sectionRef: refId,
      // Encode whether this section is required in maxLength (convention: -1 = required)
      maxLength: isReq ? -1 : undefined,
    });
  }

  // ---- Brand-wide fields ----
  out.push(...fieldsForBrandConfig(input.brandConfig));

  // ---- Per-section editable fields (only for enabled sections) ----
  allSections.forEach(({ section, index }, position) => {
    if (section.enabled === false) return;
    out.push(...fieldsForSection(section, index, position, bentoDefaults));
  });

  return out;
}

// ---------------------------------------------------------------------------
// Group editable fields by their `group` label, preserving insertion order
// ---------------------------------------------------------------------------

export interface FieldGroup {
  group: string;
  fields: EditableField[];
}

export function groupEditableFields(fields: EditableField[]): FieldGroup[] {
  const groups: FieldGroup[] = [];
  const map = new Map<string, FieldGroup>();

  for (const field of fields) {
    let g = map.get(field.group);
    if (!g) {
      g = { group: field.group, fields: [] };
      map.set(field.group, g);
      groups.push(g);
    }
    g.fields.push(field);
  }

  return groups;
}

// ---------------------------------------------------------------------------
// assetSlotFromPath
// Derives a safe storage-path slug from a field path.
// Used by the upload zone to build the Supabase Storage key.
//
// Examples:
//   "sections[0].content.image_url"            → "section-0-image"
//   "sections[2].content.items[1].image_url"   → "section-2-items-1-image"
//   "brand_config.logo_url"                    → "brand-logo"
// ---------------------------------------------------------------------------

export function assetSlotFromPath(path: string): string {
  if (path === "brand_config.logo_url") return "brand-logo";
  if (path === "brand_config.hero_image_url") return "brand-hero"; // Phase 7.2

  // `sections[3]` or `sections[id=services-k3f9]` -> "3" / "id-services-k3f9"
  const ref = `(\\d+|id=${SECTION_ID_PATTERN})`;
  const slugRef = (r: string) => r.replace(/^id=/, "id-");

  // sections[N].content.image_url
  const simple = path.match(
    new RegExp(`^sections\\[${ref}\\]\\.content\\.([a-z_]+)$`),
  );
  if (simple) {
    const [, idx, key] = simple;
    const baseKey = key.replace(/_url$/, "").replace(/_/g, "-");
    return `section-${slugRef(idx)}-${baseKey}`;
  }

  // sections[N].content.items[M].image_url
  const nested = path.match(
    new RegExp(
      `^sections\\[${ref}\\]\\.content\\.([a-z_]+)\\[(\\d+)\\]\\.([a-z_]+)$`,
    ),
  );
  if (nested) {
    const [, secIdx, arrKey, itemIdx, key] = nested;
    const baseKey = key.replace(/_url$/, "").replace(/_/g, "-");
    return `section-${slugRef(secIdx)}-${arrKey}-${itemIdx}-${baseKey}`;
  }

  // Fallback: sanitise the whole path
  return path
    .replace(/[^a-z0-9]/gi, "-")
    .replace(/-+/g, "-")
    .toLowerCase()
    .slice(0, 60);
}
