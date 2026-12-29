// =============================================================================
// WaaS Phase 4: ServiceGrid
// Displays the primary trade services in a responsive grid
// =============================================================================

import type {
  ResolvedTenant,
  SectionConfig,
  ServicesSectionContent,
} from "@/lib/waas/templates/types";
import {
  extractStoredBentoOperatingHours,
  extractTenantSectionContext,
  neutralizeUngated247Text,
  neutralizeUngatedSameDayText,
  resolveTenantClaimAuthority,
} from "@/lib/waas/templates/registry";
import { TRADE_SERVICES } from "@/lib/waas/trade-services";

interface ServiceGridProps {
  tenant: ResolvedTenant;
  config: SectionConfig["config"];
  content?: ServicesSectionContent;
  /** Optional full page sections so stored bento fallback hours can be read directly. */
  sections?: SectionConfig[];
  /** Optional explicit stored fallback operating hours for claim derivation. */
  fallbackOperatingHours?: string | null;
}

export interface ResolvedServiceGridItem {
  icon: string;
  label: string;
  description?: string;
}

export type ServiceGridClaimSource =
  | string
  | SectionConfig[]
  | {
      config?: SectionConfig["config"];
      sections?: SectionConfig[] | null;
      fallbackOperatingHours?: string | null;
    }
  | null
  | undefined;

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function readOptionalHoursString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractStoredHoursFromTenant(tenant: ResolvedTenant): string | null {
  const tenantRec = asPlainRecord(tenant);
  const brandRec = asPlainRecord(tenant.brand_config);
  const siteConfigRec = asPlainRecord(tenantRec?.site_config);
  const tenantSiteConfigRec = asPlainRecord(tenantRec?.tenant_site_config);

  const sectionCandidates: unknown[] = [
    tenantRec?.active_sections_json,
    tenantRec?.sections_json,
    siteConfigRec?.active_sections_json,
    tenantSiteConfigRec?.active_sections_json,
    brandRec?.active_sections_json,
    brandRec?.sections_json,
  ];

  for (const candidate of sectionCandidates) {
    if (!Array.isArray(candidate)) continue;
    const hours = extractStoredBentoOperatingHours(
      candidate as SectionConfig[],
    );
    if (hours) return hours;
  }
  return null;
}

function resolveServiceGridFallbackHours(
  tenant: ResolvedTenant,
  claimSource?: ServiceGridClaimSource,
): string | null {
  if (typeof claimSource === "string") {
    return readOptionalHoursString(claimSource);
  }
  if (Array.isArray(claimSource)) {
    return extractStoredBentoOperatingHours(claimSource);
  }
  if (claimSource && typeof claimSource === "object") {
    const explicit = readOptionalHoursString(
      claimSource.fallbackOperatingHours,
    );
    if (explicit) return explicit;
    if (Array.isArray(claimSource.sections)) {
      return extractStoredBentoOperatingHours(claimSource.sections);
    }
    const fromConfig = readOptionalHoursString(
      claimSource.config?.fallbackOperatingHours,
    );
    if (fromConfig) return fromConfig;
  }
  return extractStoredHoursFromTenant(tenant);
}

/**
 * Resolve service cards for `ServiceGrid`, routing 24/7 and same-day claim
 * authority through the single shared `resolveTenantClaimAuthority` derivation
 * (including any stored non-legacy `bento-emergency.config.operatingHours`
 * fallback when no entered hours exist) so renderer and generator always agree.
 */
export function resolveServiceGridItems(
  tenant: ResolvedTenant,
  content?: ServicesSectionContent,
  claimSource?: ServiceGridClaimSource,
): ResolvedServiceGridItem[] {
  const trade = tenant.primary_trade ?? tenant.target_industry ?? "default";
  const fallbackServices = TRADE_SERVICES[trade] ?? TRADE_SERVICES.default;
  const rawItems: ResolvedServiceGridItem[] = content?.items?.length
    ? content.items.map((item) => ({
        icon: item.icon ?? "⭐",
        label: item.title,
        description: item.description,
      }))
    : fallbackServices.map((item) => ({ ...item, description: undefined }));

  const tenantContext = extractTenantSectionContext(tenant);
  const fallbackOperatingHours = resolveServiceGridFallbackHours(
    tenant,
    claimSource,
  );
  const { allow247, allowSameDay } = resolveTenantClaimAuthority(
    tenantContext,
    fallbackOperatingHours,
  );

  if (allow247 && allowSameDay) {
    return rawItems;
  }

  return rawItems.map((item) => {
    let label = item.label;
    let description = item.description;
    if (!allow247) {
      label = neutralizeUngated247Text(label, "heading");
      if (typeof description === "string") {
        description = neutralizeUngated247Text(description, "body");
      }
    }
    if (!allowSameDay) {
      label = neutralizeUngatedSameDayText(label);
      if (typeof description === "string") {
        description = neutralizeUngatedSameDayText(description);
      }
    }
    return {
      ...item,
      label,
      description,
    };
  });
}

export function ServiceGrid({
  tenant,
  config,
  content,
  sections,
  fallbackOperatingHours,
}: ServiceGridProps) {
  const columns = (config.columns as number) ?? 3;
  const showIcons = config.showIcons !== false;
  const serviceItems = resolveServiceGridItems(tenant, content, {
    config,
    sections,
    fallbackOperatingHours,
  });
  const businessName =
    tenant.brand_config.business_name ?? tenant.legal_name ?? "Our Team";

  const gridClass =
    columns === 2
      ? "grid-cols-1 sm:grid-cols-2"
      : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3";

  return (
    <section
      className="py-20 px-4 sm:px-6 lg:px-8"
      style={{ backgroundColor: "var(--brand-background)" }}
      aria-label="Services"
    >
      <div className="max-w-7xl mx-auto">
        {/* Section header */}
        <div className="text-center mb-14">
          <span
            className="inline-block text-sm font-semibold uppercase tracking-widest mb-3 px-4 py-1.5 rounded-full"
            style={{
              backgroundColor: "var(--brand-accent)",
              color: "var(--brand-primary)",
            }}
          >
            {content?.eyebrow ?? "Our Services"}
          </span>
          <h2
            className="font-brand-heading text-3xl sm:text-4xl font-bold mb-4"
            style={{ color: "var(--brand-text)" }}
          >
            {content?.headline ?? `What ${businessName} Does Best`}
          </h2>
          <p
            className="font-brand-body text-lg max-w-2xl mx-auto"
            style={{ color: "var(--brand-text)", opacity: 0.65 }}
          >
            {content?.subheadline ??
              "From routine maintenance to emergency calls, we handle it all with expert care and transparent pricing."}
          </p>
        </div>

        {/* Service cards */}
        <div className={`grid ${gridClass} gap-6`}>
          {serviceItems.map(({ icon, label, description }) => (
            <div
              key={label}
              className="group flex items-start gap-4 p-6 rounded-2xl border transition-all hover:-translate-y-1 hover:shadow-lg"
              style={{
                borderColor: "var(--brand-accent)",
                backgroundColor: "var(--brand-background)",
              }}
            >
              {showIcons && (
                <span
                  className="flex-shrink-0 w-12 h-12 flex items-center justify-center rounded-xl text-2xl"
                  style={{ backgroundColor: "var(--brand-accent)" }}
                  aria-hidden="true"
                >
                  {icon}
                </span>
              )}
              <div>
                <h3
                  className="font-brand-heading font-semibold text-lg mb-1 group-hover:text-brand-primary transition-colors"
                  style={{ color: "var(--brand-text)" }}
                >
                  {label}
                </h3>
                <p
                  className="font-brand-body text-sm"
                  style={{ color: "var(--brand-text)", opacity: 0.6 }}
                >
                  {description ??
                    "Professional, reliable, and backed by our satisfaction guarantee."}
                </p>
              </div>
            </div>
          ))}
        </div>

        {/* Bottom CTA */}
        <div className="text-center mt-12">
          <p
            className="font-brand-body text-base mb-4"
            style={{ color: "var(--brand-text)", opacity: 0.6 }}
          >
            {content?.bottomCtaText ??
              "Don't see what you need? We offer more services than listed here."}
          </p>
          {tenant.brand_config.contact?.phone && (
            <a
              href={`tel:${tenant.brand_config.contact.phone.replace(/\D/g, "")}`}
              className="inline-flex items-center gap-2 px-6 py-3 rounded-xl font-semibold text-white transition-opacity hover:opacity-90"
              style={{ backgroundColor: "var(--brand-primary)" }}
            >
              📞 Call Us: {tenant.brand_config.contact.phone}
            </a>
          )}
        </div>
      </div>
    </section>
  );
}
