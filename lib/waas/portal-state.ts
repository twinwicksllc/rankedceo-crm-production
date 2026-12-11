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
