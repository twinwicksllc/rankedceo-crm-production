"use server";

import type {
  OnboardingStep1Data,
  OnboardingStep2Data,
  DomainWishlistItem,
} from "@/lib/waas/types";
import {
  getRawClient,
  updateTenantWithFallback,
  insertTenantWithFallback,
  isMissingSchemaTable,
  mergeStep1BrandConfigOnUpdate,
} from "./_shared";
import type { ActionResult } from "./_shared";
import { ONBOARDING_SESSION_ERROR } from "./_shared";
import { extractAuditDataForPreFill } from "./audit";
import {
  signOnboardingProof,
  verifyOnboardingProof,
} from "@/lib/waas/onboarding-proof";
import { randomUUID } from "node:crypto";
import {
  ONBOARDING_META_KEY,
  ONBOARDING_RATE_ERROR,
  checkOnboardingStart,
} from "@/lib/waas/services/onboarding-guard";
import { countTenants, currentIpHash } from "./_guard";

// ---------------------------------------------------------------------------
// Step 1: Save Business Identity
// ---------------------------------------------------------------------------

export async function saveOnboardingStep1(
  tenantId: string | null,
  data: OnboardingStep1Data,
  auditId?: string | null,
  email?: string | null,
  /** Required when `tenantId` is given: the proof step 1 issued for it. */
  onboardingProof?: string | null,
  /** Abuse-guard signals from the form (honeypot value, time the form was shown). */
  guardSignals?: { website?: string | null; shownAt?: number | null } | null,
): Promise<ActionResult<{ tenantId: string; onboardingProof: string }>> {
  try {
    // Updating an existing tenant needs the proof issued when it was created,
    // so a bare tenant ID can neither edit it nor obtain a proof for it.
    if (tenantId && !verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const supabase = getRawClient();

    // Abuse guard (F8): only when a NEW tenant would be created. Updating an
    // existing tenant already needs its proof.
    let creatorIpHash: string | null = null;
    if (!tenantId) {
      const signals = {
        website: guardSignals?.website,
        shownAt: guardSignals?.shownAt,
        now: Date.now(),
      };
      // Bot signals first: no database work for a request that is already out.
      let verdict = checkOnboardingStart({
        ...signals,
        counts: { ip: 0, email: 0, audit: 0 },
      });
      if (verdict === "ok") {
        creatorIpHash = await currentIpHash();
        verdict = checkOnboardingStart({
          ...signals,
          counts: {
            ip: await countTenants(supabase, "ip", { ipHash: creatorIpHash }),
            email: await countTenants(supabase, "email", {
              email: email?.trim() || null,
            }),
            audit: await countTenants(supabase, "audit", { auditId }),
          },
        });
      }
      if (verdict === "bot") {
        // Fake success: nothing is created and the bot learns nothing. The
        // proof is not valid, so every later step refuses it.
        return {
          success: true,
          data: { tenantId: randomUUID(), onboardingProof: "invalid" },
        };
      }
      if (verdict === "rate_limited") {
        return { success: false, error: ONBOARDING_RATE_ERROR };
      }
    }

    // Generate a slug from the legal name
    const slug =
      data.legal_name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .substring(0, 50) +
      "-" +
      Math.random().toString(36).substring(2, 7);

    const locationLabel = `${data.city}, ${data.state}`;

    // Validate audit identity server-side against the submitted legal name before
    // merging audit enhancements or persisting source_audit_id; detach mismatched
    // audits so enhancements and client-portal scores never cross-contaminate,
    // while recording provenance (`origin_audit_id`) for admin visibility when the
    // user arrived from a real audit link and never clicked "Clear pre-fill".
    const { audit_enhancements, audit_matched, audit_found } =
      await extractAuditDataForPreFill(auditId, data.legal_name);
    const effectiveAuditId = auditId && audit_matched ? auditId : null;
    const detachedOriginAuditId =
      auditId && audit_found && !audit_matched ? auditId : null;

    const rawServicesOffered: unknown = data.services_offered;
    const normalizedServicesOffered =
      typeof rawServicesOffered === "string"
        ? rawServicesOffered.trim() || null
        : Array.isArray(rawServicesOffered)
          ? rawServicesOffered
              .map((s) => (typeof s === "string" ? s.trim() : ""))
              .filter(Boolean)
              .join(", ") || null
          : null;

    const baseBrandConfig = {
      business_name: data.legal_name,
      tagline: data.tagline || null,
      ...(effectiveAuditId ? { source_audit_id: effectiveAuditId } : {}),
      ...(detachedOriginAuditId
        ? { origin_audit_id: detachedOriginAuditId }
        : {}),
      colors: {
        primary: "#2563EB",
        secondary: "#1E40AF",
        accent: "#DBEAFE",
        background: "#FFFFFF",
        text: "#111827",
      },
      contact: {
        email: email ?? null,
        phone: data.phone || null,
        address: data.physical_address,
        city: data.city,
        state: data.state,
        zip: data.zip,
      },
      intake_profile: {
        business_type: data.business_type || null,
        services_offered: normalizedServicesOffered,
        business_hours: data.business_hours || null,
        target_audience: data.target_audience || null,
        primary_trade: data.primary_trade,
      },
    };

    // Merge audit enhancements only when the audit matches this business
    const brand_config =
      effectiveAuditId && audit_enhancements
        ? { ...baseBrandConfig, ...audit_enhancements }
        : baseBrandConfig;

    const payload = {
      legal_name: data.legal_name,
      physical_address: data.physical_address,
      city: data.city,
      state: data.state,
      zip: data.zip,
      primary_trade: data.primary_trade,
      target_industry: data.primary_trade,
      target_location: locationLabel,
      source_audit_id: effectiveAuditId,
      submitted_by_email: email ?? null,
      status: "onboarding",
      onboarding_step: 2,
      updated_at: new Date().toISOString(),
      brand_config,
    };

    if (tenantId) {
      // Update existing tenant. The update replaces brand_config, so carry over
      // the stored onboarding meta (creator IP hash), selected template, domain
      // wishlist, and brand/step 2-5 fields so a back/next through step 1 never
      // drops them.
      const { data: prior, error: priorError } = await supabase
        .from("tenants")
        .select("brand_config")
        .eq("id", tenantId)
        .maybeSingle();
      if (priorError) {
        return { success: false, error: priorError.message };
      }
      const rawPriorBrand = (
        prior as { brand_config?: unknown } | null
      )?.brand_config;
      const priorBrand: Record<string, unknown> | undefined =
        rawPriorBrand &&
        typeof rawPriorBrand === "object" &&
        !Array.isArray(rawPriorBrand)
          ? (rawPriorBrand as Record<string, unknown>)
          : undefined;
      const keptMeta = priorBrand?.[ONBOARDING_META_KEY];
      const mergedBrandConfig = mergeStep1BrandConfigOnUpdate(
        priorBrand,
        payload.brand_config,
        ONBOARDING_META_KEY,
      );
      const { error } = await updateTenantWithFallback(supabase, tenantId, {
        ...payload,
        brand_config: keptMeta
          ? { ...mergedBrandConfig, [ONBOARDING_META_KEY]: keptMeta }
          : mergedBrandConfig,
      });
      if (error) return { success: false, error: error.message };
      const proof = signOnboardingProof(tenantId);
      if (!proof) return { success: false, error: ONBOARDING_SESSION_ERROR };
      return { success: true, data: { tenantId, onboardingProof: proof } };
    } else {
      // Create new tenant. The creator's IP hash is kept in brand_config so the
      // per-IP caps can count tenants without a schema change.
      const { id, error } = await insertTenantWithFallback(supabase, {
        ...payload,
        brand_config: {
          ...payload.brand_config,
          ...(creatorIpHash
            ? { [ONBOARDING_META_KEY]: { ip_hash: creatorIpHash } }
            : {}),
        },
        slug,
        package_tier: "standard",
      });
      if (error || !id)
        return {
          success: false,
          error: error?.message ?? "Tenant insert failed",
        };
      const proof = signOnboardingProof(id);
      if (!proof) return { success: false, error: ONBOARDING_SESSION_ERROR };
      return { success: true, data: { tenantId: id, onboardingProof: proof } };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Step 2: Save Domain Wishlist
// ---------------------------------------------------------------------------

export async function saveOnboardingStep2(
  tenantId: string,
  data: OnboardingStep2Data,
  /** The proof step 1 issued for this tenant. */
  onboardingProof?: string | null,
): Promise<ActionResult> {
  try {
    // A tenant ID alone is not enough: needs the proof issued at step 1.
    if (!verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const supabase = getRawClient();

    // Always persist wishlist in tenant config so onboarding works even when
    // optional domain_requests migration has not been applied in an environment.
    const { data: tenantSnapshot } = await supabase
      .from("tenants")
      .select("brand_config")
      .eq("id", tenantId)
      .single();

    const existingBrandConfig =
      (tenantSnapshot as { brand_config: Record<string, unknown> } | null)
        ?.brand_config ?? {};
    const normalizedWishlist = data.domains.map((d: DomainWishlistItem) => ({
      domain_name: d.domain_name,
      extension: d.extension,
      priority: d.priority,
      full_domain: `${d.domain_name}${d.extension}`,
      status: "requested",
    }));

    const { error: wishlistPersistError } = await updateTenantWithFallback(
      supabase,
      tenantId,
      {
        brand_config: {
          ...existingBrandConfig,
          domain_wishlist: normalizedWishlist,
        },
        updated_at: new Date().toISOString(),
      },
    );

    if (wishlistPersistError) {
      return { success: false, error: wishlistPersistError.message };
    }

    // Delete existing domain requests for this tenant (in case of re-submission)
    const { error: deleteError } = await supabase
      .from("domain_requests")
      .delete()
      .eq("tenant_id", tenantId);
    if (
      deleteError &&
      !isMissingSchemaTable(deleteError.message, "domain_requests")
    ) {
      return { success: false, error: deleteError.message };
    }

    // Insert new domain requests
    const requests = data.domains.map((d: DomainWishlistItem) => ({
      tenant_id: tenantId,
      domain_name: d.domain_name,
      extension: d.extension,
      priority: d.priority,
      status: "requested",
    }));

    if (requests.length > 0) {
      const { error } = await supabase.from("domain_requests").insert(requests);
      if (error && !isMissingSchemaTable(error.message, "domain_requests")) {
        return { success: false, error: error.message };
      }
    }

    // Advance onboarding step
    const { error: tenantUpdateError } = await updateTenantWithFallback(
      supabase,
      tenantId,
      {
        onboarding_step: 3,
        updated_at: new Date().toISOString(),
      },
    );

    if (tenantUpdateError) {
      return { success: false, error: tenantUpdateError.message };
    }

    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Step 3: Save Brand Identity (colors + logo URL after client-side upload)
// ---------------------------------------------------------------------------

export async function saveOnboardingStep3(
  tenantId: string,
  primaryColor: string,
  secondaryColor: string,
  textColor: string,
  logoUrl: string | null,
  businessName: string,
  /** The proof step 1 issued for this tenant. */
  onboardingProof?: string | null,
): Promise<ActionResult> {
  try {
    // A tenant ID alone is not enough: needs the proof issued at step 1.
    if (!verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const supabase = getRawClient();

    // Fetch existing brand_config to merge
    const { data: tenant } = await supabase
      .from("tenants")
      .select("brand_config")
      .eq("id", tenantId)
      .single();

    const existingConfig =
      (tenant as { brand_config: Record<string, unknown> } | null)
        ?.brand_config ?? {};

    const updatedBrandConfig = {
      ...existingConfig,
      business_name: businessName,
      logo_url: logoUrl,
      colors: {
        primary: primaryColor,
        secondary: secondaryColor,
        accent: primaryColor + "33", // 20% opacity version of primary
        background: "#FFFFFF",
        text: textColor,
      },
    };

    const { error } = await updateTenantWithFallback(supabase, tenantId, {
      brand_config: updatedBrandConfig,
      onboarding_step: 4,
      updated_at: new Date().toISOString(),
    });

    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}
