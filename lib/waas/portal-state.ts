// =============================================================================
// Portal pre-build state
//
// Right after submit the customer can open their portal before any site
// variant exists. In that window the editor tabs have nothing to edit, so the
// portal shows a "pending review" page and hides them. Pure functions so the
// rule is unit tested and shared by the server page and the client shell.
// =============================================================================

export interface PortalBuildState {
  selectedVariantIndex: number | null;
  approvalAt: string | null;
  approvalLocked: boolean;
}

/** Tabs that need a built site variant to do anything. */
export const EDITOR_TABS = ["edit", "layout", "history"] as const;

export function isEditorTab(tab: string): boolean {
  return (EDITOR_TABS as readonly string[]).includes(tab);
}

/**
 * True while there is no site to edit or review yet: no selected variant and
 * nothing approved. Once a variant exists, or the site was approved, this is
 * false and the full portal shows.
 */
export function isAwaitingBuild(s: PortalBuildState): boolean {
  return s.selectedVariantIndex == null && !s.approvalAt && !s.approvalLocked;
}

/** What the page should render for a requested tab. */
export function resolvePortalTab(requested: string, s: PortalBuildState): string {
  return isAwaitingBuild(s) && isEditorTab(requested) ? "overview" : requested;
}

// ---------------------------------------------------------------------------
// Profile completeness normalization
//
// Onboarding collects USP in Step 5 (`brand_config.content.usp`) and optional
// identity fields in Step 1 (`brand_config.tagline`, `brand_config.contact`,
// `brand_config.intake_profile`). Normalizing equivalent persisted locations
// prevents the portal's "Complete your profile" card from reporting entered
// data as missing while never fabricating genuinely uncollected fields.
// ---------------------------------------------------------------------------

function nonEmptyTrimmed(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function extractServicesString(value: unknown): string | null {
  const direct = nonEmptyTrimmed(value);
  if (direct) return direct;
  if (!Array.isArray(value)) return null;
  const items = value
    .map((entry) => {
      const s = nonEmptyTrimmed(entry);
      if (s) return s;
      const rec = asRecord(entry);
      return (
        nonEmptyTrimmed(rec.name) ??
        nonEmptyTrimmed(rec.title) ??
        nonEmptyTrimmed(rec.label)
      );
    })
    .filter((item): item is string => Boolean(item));
  return items.length > 0 ? items.join(", ") : null;
}

/**
 * Returns a shallow-normalized copy of `brandConfig` so `getMissingProfileFields`
 * recognizes onboarding-entered data stored under equivalent keys (e.g.
 * `content.usp` for tagline, top-level/array `services` for `services_offered`,
 * or top-level `target_audience`) without mutating the input or fabricating
 * values for genuinely uncollected fields.
 */
export function normalizeBrandConfigForProfileCheck<T extends object>(
  brandConfig: T,
): T {
  const raw = asRecord(brandConfig);
  const contact = asRecord(raw.contact);
  const intake = asRecord(raw.intake_profile);
  const content = asRecord(raw.content);

  const tagline =
    nonEmptyTrimmed(raw.tagline) ??
    nonEmptyTrimmed(content.usp) ??
    nonEmptyTrimmed(raw.usp);

  const phone =
    nonEmptyTrimmed(contact.phone) ?? nonEmptyTrimmed(raw.phone);

  const servicesOffered =
    extractServicesString(intake.services_offered) ??
    extractServicesString(intake.services) ??
    extractServicesString(raw.services_offered) ??
    extractServicesString(raw.services) ??
    extractServicesString(raw.selected_services) ??
    extractServicesString(content.services_offered) ??
    extractServicesString(content.services);

  const businessHours =
    nonEmptyTrimmed(intake.business_hours) ??
    nonEmptyTrimmed(raw.business_hours) ??
    nonEmptyTrimmed(contact.business_hours) ??
    nonEmptyTrimmed(contact.hours);

  const targetAudience =
    nonEmptyTrimmed(intake.target_audience) ??
    nonEmptyTrimmed(raw.target_audience) ??
    nonEmptyTrimmed(content.target_audience);

  const nextContact =
    phone && !nonEmptyTrimmed(contact.phone)
      ? { ...contact, phone }
      : raw.contact;

  const needsIntakePatch =
    (servicesOffered && !nonEmptyTrimmed(intake.services_offered)) ||
    (businessHours && !nonEmptyTrimmed(intake.business_hours)) ||
    (targetAudience && !nonEmptyTrimmed(intake.target_audience));

  const nextIntake = needsIntakePatch
    ? {
        ...intake,
        ...(servicesOffered && !nonEmptyTrimmed(intake.services_offered)
          ? { services_offered: servicesOffered }
          : {}),
        ...(businessHours && !nonEmptyTrimmed(intake.business_hours)
          ? { business_hours: businessHours }
          : {}),
        ...(targetAudience && !nonEmptyTrimmed(intake.target_audience)
          ? { target_audience: targetAudience }
          : {}),
      }
    : raw.intake_profile;

  const normalized: Record<string, unknown> = {
    ...raw,
    ...(tagline && !nonEmptyTrimmed(raw.tagline) ? { tagline } : {}),
    ...(nextContact !== undefined ? { contact: nextContact } : {}),
    ...(nextIntake !== undefined ? { intake_profile: nextIntake } : {}),
  };

  return normalized as unknown as T;
}
