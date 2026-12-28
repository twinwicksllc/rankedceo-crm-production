"use client";

import Link from "next/link";
import { normalizeBrandConfigForProfileCheck } from "@/lib/waas/portal-state";

interface MissingField {
  key: string;
  label: string;
}

interface CompleteProfileCardProps {
  tenantId: string;
  reviewToken: string;
  missingFields: MissingField[];
}

/**
 * Card displayed on portal home to encourage clients to complete optional profile fields.
 * Shows up when at least one optional field is missing.
 */
export function CompleteProfileCard({
  reviewToken,
  missingFields,
}: CompleteProfileCardProps) {
  if (missingFields.length === 0) return null;

  const fieldsText =
    missingFields.length === 1
      ? missingFields[0].label
      : `${missingFields.length} fields`;

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 mb-5">
      <div className="flex gap-4">
        <div className="shrink-0 flex items-start pt-0.5">
          <span className="text-xl">📝</span>
        </div>
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-amber-900 mb-1">
            Complete your profile
          </h3>
          <p className="text-xs text-amber-800 mb-3">
            Add {fieldsText} to make your website more complete and improve SEO.
          </p>
          <div className="space-y-1 mb-3">
            {missingFields.map((field) => (
              <p
                key={field.key}
                className="text-xs text-amber-700 flex items-center gap-1.5"
              >
                <span className="w-1 h-1 rounded-full bg-amber-600 shrink-0" />
                {field.label}
              </p>
            ))}
          </div>
          <Link
            href={`/edit/${reviewToken}?tab=edit`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-medium hover:bg-amber-700 transition-colors"
          >
            Add missing details →
          </Link>
        </div>
      </div>
    </div>
  );
}

function isMissingValue(value: unknown): boolean {
  if (!value) return true;
  if (typeof value === "string") return value.trim().length === 0;
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

/**
 * Helper to identify missing optional profile fields from tenant data.
 *
 * Accepts either a tenant record (`{ brand_config, usp? }`) or a direct
 * `brand_config` object (as passed by `PortalHome`), and inspects both the
 * nested onboarding paths (`contact.phone`, `intake_profile.*`, `content.usp`)
 * and top-level legacy keys via `normalizeBrandConfigForProfileCheck`.
 */
export function getMissingProfileFields(
  tenantData: Record<string, unknown>,
): MissingField[] {
  const fields: MissingField[] = [];

  const hasWrappedBrandConfig =
    "brand_config" in tenantData &&
    (tenantData.brand_config === null ||
      tenantData.brand_config === undefined ||
      typeof tenantData.brand_config === "object");

  const rawBrandConfig = (
    hasWrappedBrandConfig
      ? ((tenantData.brand_config as Record<string, unknown> | null) ?? {})
      : tenantData
  ) as Record<string, unknown>;

  const mergedInput: Record<string, unknown> =
    hasWrappedBrandConfig &&
    !rawBrandConfig.usp &&
    typeof tenantData.usp === "string" &&
    tenantData.usp.trim()
      ? { ...rawBrandConfig, usp: tenantData.usp }
      : rawBrandConfig;

  const normalized = normalizeBrandConfigForProfileCheck(
    mergedInput,
  ) as Record<string, unknown>;

  const contact =
    normalized.contact &&
    typeof normalized.contact === "object" &&
    !Array.isArray(normalized.contact)
      ? (normalized.contact as Record<string, unknown>)
      : {};
  const intake =
    normalized.intake_profile &&
    typeof normalized.intake_profile === "object" &&
    !Array.isArray(normalized.intake_profile)
      ? (normalized.intake_profile as Record<string, unknown>)
      : {};

  // Check each optional field from its normalized canonical location (falling
  // back to top-level keys for backwards compatibility with legacy records).
  const optionalFields: Array<[string, string, unknown]> = [
    ["tagline", "Business tagline", normalized.tagline],
    ["phone", "Phone number", contact.phone ?? normalized.phone],
    [
      "services_offered",
      "Services offered",
      intake.services_offered ?? normalized.services_offered,
    ],
    [
      "business_hours",
      "Business hours",
      intake.business_hours ?? normalized.business_hours,
    ],
    [
      "target_audience",
      "Target audience",
      intake.target_audience ?? normalized.target_audience,
    ],
  ];

  for (const [key, label, value] of optionalFields) {
    if (isMissingValue(value)) {
      fields.push({ key, label });
    }
  }

  return fields;
}
