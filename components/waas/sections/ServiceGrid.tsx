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
  extractTenantSectionContext,
  neutralizeUngated247Text,
  neutralizeUngatedSameDayText,
  tenantClaims247,
  tenantClaimsSameDay,
} from "@/lib/waas/templates/registry";
import { TRADE_SERVICES } from "@/lib/waas/trade-services";

interface ServiceGridProps {
  tenant: ResolvedTenant;
  config: SectionConfig["config"];
  content?: ServicesSectionContent;
}

export interface ResolvedServiceGridItem {
  icon: string;
  label: string;
  description?: string;
}

/**
 * Resolve service cards for `ServiceGrid`, applying the same tenant-context
 * 24/7 and same-day claim gates to both explicit `content.items` and
 * `TRADE_SERVICES` fallbacks so renderer fallbacks can never bypass gating.
 */
export function resolveServiceGridItems(
  tenant: ResolvedTenant,
  content?: ServicesSectionContent,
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
  const allow247 = tenantClaims247(tenantContext);
  const allowSameDay = tenantClaimsSameDay(tenantContext);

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

export function ServiceGrid({ tenant, config, content }: ServiceGridProps) {
  const columns = (config.columns as number) ?? 3;
  const showIcons = config.showIcons !== false;
  const serviceItems = resolveServiceGridItems(tenant, content);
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
