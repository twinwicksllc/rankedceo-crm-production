// =============================================================================
// WaaS B2: derived service pages
//
// Service pages (`/services/[slug]`) are derived from the items of the enabled
// `services` (and `bento-emergency`) sections. No table backs them yet
// (DEC-0037). `ServicePageOverride` is the seam a future `service_pages` table
// plugs into: overrides are keyed by slug and win over the derived content.
// =============================================================================

import type { SectionConfig } from "@/lib/waas/templates/types";
import { tradeFallbackLabels } from "@/lib/waas/trade-services";

export interface ServicePage {
  slug: string;
  name: string;
  description?: string;
  /** Page <title>; falls back to the service name. */
  metaTitle?: string;
  /** Meta description; falls back to the description. */
  metaDescription?: string;
  /** Extra body paragraphs (override only). */
  body?: string[];
  /** Q&A pairs (override only). */
  faq?: Array<{ question: string; answer: string }>;
}

/** Per-service content a future `service_pages` table can supply, keyed by slug. */
export type ServicePageOverride = Partial<Omit<ServicePage, "slug">> & {
  slug: string;
};

const SERVICE_SECTION_TYPES = new Set(["services", "bento-emergency"]);
const MAX_SLUG_LENGTH = 60;

export function slugifyServiceName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG_LENGTH)
    .replace(/-+$/g, "");
}

/**
 * Derive service pages from enabled services sections. Duplicate titles
 * (case-insensitive) collapse to the first; slug collisions get `-2`, `-3`.
 * Slugs are stable for a given title, independent of item order changes
 * other than collisions. A services section without items falls back to the
 * trade list ServiceGrid renders, so visible cards and pages agree.
 */
export function deriveServicePages(
  sections: SectionConfig[],
  overrides: ServicePageOverride[] = [],
  /** Trade used for the same fallback list ServiceGrid shows when a services section has no items. */
  trade?: string | null,
): ServicePage[] {
  const overrideBySlug = new Map(overrides.map((o) => [o.slug, o]));
  const seenTitles = new Set<string>();
  const usedSlugs = new Set<string>();
  const pages: ServicePage[] = [];

  for (const section of sections) {
    if (!section.enabled || !SERVICE_SECTION_TYPES.has(section.section)) {
      continue;
    }
    const content = section.content as
      | { items?: Array<{ title?: unknown; description?: unknown }> }
      | undefined;
    let items: Array<{ title?: unknown; description?: unknown }> = [];
    if (Array.isArray(content?.items) && content.items.length > 0) {
      items = content.items;
    } else if (section.section === "services") {
      // Mirror ServiceGrid: no items -> trade fallback cards. Trades without a
      // specific list (generic "default" cards) get no pages.
      items = (tradeFallbackLabels(trade) ?? []).map((title) => ({ title }));
    }

    for (const item of items) {
      const name = typeof item?.title === "string" ? item.title.trim() : "";
      if (!name) continue;
      const titleKey = name.toLowerCase();
      if (seenTitles.has(titleKey)) continue;

      const base = slugifyServiceName(name);
      if (!base) continue;
      seenTitles.add(titleKey);

      let slug = base;
      for (let n = 2; usedSlugs.has(slug); n++) slug = `${base}-${n}`;
      usedSlugs.add(slug);

      const description =
        typeof item.description === "string" && item.description.trim()
          ? item.description.trim()
          : undefined;
      const override = overrideBySlug.get(slug);
      pages.push({
        name,
        description,
        ...override,
        slug,
      });
    }
  }
  return pages;
}

export function findServicePage(
  sections: SectionConfig[],
  slug: string,
  overrides: ServicePageOverride[] = [],
  trade?: string | null,
): ServicePage | null {
  return (
    deriveServicePages(sections, overrides, trade).find((p) => p.slug === slug) ??
    null
  );
}

/** schema.org Service node for one service page. */
export function buildServicePageJsonLd(input: {
  page: ServicePage;
  pageUrl: string;
  businessName: string;
  businessUrl: string;
  serviceAreas?: string[];
}): Record<string, unknown> {
  const { page, pageUrl, businessName, businessUrl, serviceAreas } = input;
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${pageUrl}#service`,
    name: page.name,
    url: pageUrl,
    ...(page.description ? { description: page.description } : {}),
    provider: { "@type": "LocalBusiness", name: businessName, url: businessUrl },
    ...(serviceAreas && serviceAreas.length > 0
      ? {
          areaServed: serviceAreas.map((name) => ({
            "@type": "Place",
            name,
          })),
        }
      : {}),
  };
}
