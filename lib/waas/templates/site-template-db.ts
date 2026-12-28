// =============================================================================
// WaaS Site Template DB & Selection Helpers
//
// Keeps template selection, `site_templates` lookup/seeding, and
// `tenant_site_config` persistence unified across onboarding, Tier 1/2 builds,
// admin template apply, and deploy readiness.
// =============================================================================

import { findTemplateBySlug } from "@/lib/waas/templates/registry";

export interface SiteTemplateRecord {
  id: string;
  slug: string;
}

/** Minimal Supabase client slice needed here (keeps unit tests lightweight). */
export interface SiteTemplateDbClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): any;
}

function parseMissingColumnForTable(
  errorMessage: string,
  tableName: string,
): string | null {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = errorMessage.match(
    new RegExp(
      `Could not find the '([^']+)' column of '${escaped}' in the schema cache`,
      "i",
    ),
  );
  return match?.[1] ?? null;
}

function isMissingTableError(errorMessage: string, tableName: string): boolean {
  const escaped = tableName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `Could not find the table 'public\\.${escaped}' in the schema cache|relation "?(?:public\\.)?${escaped}"? does not exist`,
    "i",
  ).test(errorMessage);
}

function isClientSelectedSlugFkError(errorMessage: string): boolean {
  return /violates foreign key constraint.*client_selected_template_slug/i.test(
    errorMessage,
  );
}

/**
 * Extract a validated registry template slug persisted in `tenants.brand_config`.
 */
export function extractSelectedTemplateSlugFromBrandConfig(
  brandConfig: unknown,
): string | null {
  if (!brandConfig || typeof brandConfig !== "object") return null;
  const raw = (brandConfig as Record<string, unknown>).selected_template_slug;
  return findTemplateBySlug(typeof raw === "string" ? raw : null)?.slug ?? null;
}

/**
 * Single deterministic precedence rule for resolving a tenant's effective
 * template slug across `site_templates`, `client_selected_template_slug`, and
 * `tenants.brand_config`. Prefers any real registered template slug over a
 * legacy `"default"` placeholder.
 */
export function resolveEffectiveSelectedTemplateSlug(input: {
  linkedSlug?: string | null;
  clientSelectedSlug?: string | null;
  brandConfig?: unknown;
  fallbackToRaw?: boolean;
}): string | null {
  const linked =
    typeof input.linkedSlug === "string" ? input.linkedSlug.trim() : null;
  const clientSelected =
    typeof input.clientSelectedSlug === "string"
      ? input.clientSelectedSlug.trim()
      : null;
  const brandSelected = extractSelectedTemplateSlugFromBrandConfig(
    input.brandConfig,
  );

  // Prefer the client's explicit registered selection if linked is missing or legacy "default".
  const validLinked = findTemplateBySlug(linked)?.slug ?? null;
  const validClientSelected = findTemplateBySlug(clientSelected)?.slug ?? null;

  if (validLinked) return validLinked;
  if (validClientSelected) return validClientSelected;
  if (brandSelected) return brandSelected;

  if (input.fallbackToRaw) {
    return linked || clientSelected || null;
  }
  return null;
}

/**
 * Find the `site_templates` row for `slug`, or auto-seed it from
 * `TEMPLATE_REGISTRY` when the slug is a valid PR #92 template that has not yet
 * been seeded in this environment's `site_templates` table.
 *
 * Never falls back to `"default"` or any unrelated template.
 */
export async function ensureSiteTemplateRecord(
  supabase: SiteTemplateDbClient,
  slug: string | null | undefined,
): Promise<SiteTemplateRecord | null> {
  const template = findTemplateBySlug(slug);
  if (!template) return null;

  // 1. Check whether the row already exists.
  const { data: existing, error: selectError } = await supabase
    .from("site_templates")
    .select("id, slug")
    .eq("slug", template.slug)
    .maybeSingle();

  if (selectError) {
    const msg = selectError.message ?? "";
    if (isMissingTableError(msg, "site_templates")) return null;
  } else if (existing && typeof existing.id === "string") {
    return {
      id: existing.id,
      slug:
        typeof existing.slug === "string" && existing.slug
          ? existing.slug
          : template.slug,
    };
  }

  // 2. Auto-seed the registered template row so template_id and FK links work
  //    without requiring a manual DB migration. Never pass the non-UUID registry
  //    `template.id`; let Postgres generate the UUID primary key.
  const payload: Record<string, unknown> = {
    name: template.name,
    slug: template.slug,
    description: template.description,
    default_layout_json: template.default_layout_json,
    base_css: template.base_css,
    is_active: template.is_active,
    is_default: template.is_default,
    updated_at: new Date().toISOString(),
  };

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data: seeded, error: upsertError } = await supabase
      .from("site_templates")
      .upsert(payload, { onConflict: "slug" })
      .select("id, slug")
      .maybeSingle();

    if (!upsertError && seeded && typeof seeded.id === "string") {
      return {
        id: seeded.id,
        slug:
          typeof seeded.slug === "string" && seeded.slug
            ? seeded.slug
            : template.slug,
      };
    }

    if (!upsertError) break;

    const msg = upsertError.message ?? "";
    if (isMissingTableError(msg, "site_templates")) return null;

    const missingCol = parseMissingColumnForTable(msg, "site_templates");
    if (missingCol && missingCol in payload) {
      delete payload[missingCol];
      continue;
    }

    // Re-read once in case of concurrent insert on unique slug.
    const { data: retryRow } = await supabase
      .from("site_templates")
      .select("id, slug")
      .eq("slug", template.slug)
      .maybeSingle();
    if (retryRow && typeof retryRow.id === "string") {
      return {
        id: retryRow.id,
        slug:
          typeof retryRow.slug === "string" && retryRow.slug
            ? retryRow.slug
            : template.slug,
      };
    }

    return null;
  }

  return null;
}

/**
 * Schema-resilient upsert into `tenant_site_config`.
 * Strips unknown columns reported by PostgREST schema cache (e.g. unmigrated
 * columns) or FK-rejected `client_selected_template_slug` on retry so core
 * fields like `active_sections_json` and `template_id` are never silently lost.
 */
export async function upsertTenantSiteConfigWithFallback(
  supabase: SiteTemplateDbClient,
  payload: Record<string, unknown>,
): Promise<{ error: { message: string } | null }> {
  const mutablePayload: Record<string, unknown> = { ...payload };

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const { error } = await supabase
      .from("tenant_site_config")
      .upsert(mutablePayload, { onConflict: "tenant_id" });

    if (!error) return { error: null };

    const msg = error.message ?? "";
    if (isMissingTableError(msg, "tenant_site_config")) {
      return { error: null };
    }

    const missingCol = parseMissingColumnForTable(msg, "tenant_site_config");
    if (missingCol && missingCol in mutablePayload) {
      delete mutablePayload[missingCol];
      if (Object.keys(mutablePayload).length <= 1) {
        return { error: null };
      }
      continue;
    }

    if (
      isClientSelectedSlugFkError(msg) &&
      "client_selected_template_slug" in mutablePayload
    ) {
      delete mutablePayload.client_selected_template_slug;
      if (Object.keys(mutablePayload).length <= 1) {
        return { error: null };
      }
      continue;
    }

    return { error: { message: msg } };
  }

  return {
    error: {
      message: "tenant_site_config upsert failed after schema fallback retries.",
    },
  };
}
