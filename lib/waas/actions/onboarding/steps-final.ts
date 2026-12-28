"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import type {
  OnboardingStepTemplateData,
  OnboardingStep4Data,
  WaasPackageTier,
  WaasTenant,
} from "@/lib/waas/types";
import { ensureClientReviewToken } from "@/lib/waas/actions/admin/_review-token";
import { generateInitialSiteFromTemplate } from "@/lib/waas/services/generate-initial-site";
import { generateSeoDefaults } from "@/lib/waas/services/seo-defaults";
import { sendTenantNotification } from "@/lib/waas/services/notifications";
import { getPortalUrl } from "@/lib/waas/portal-url";
import { advanceFunnelStage } from "@/lib/waas/funnel";
import {
  ONBOARDING_RATE_ERROR,
  checkOnboardingSubmit,
  readStoredIpHash,
} from "@/lib/waas/services/onboarding-guard";
import { countTenants } from "./_guard";
import { verifyOnboardingProof } from "@/lib/waas/onboarding-proof";
import {
  ONBOARDING_SESSION_ERROR,
  getRawClient,
  updateTenantWithFallback,
  ensureLogosBucket,
} from "./_shared";
import type { ActionResult } from "./_shared";
import { findTemplateBySlug } from "@/lib/waas/templates/registry";
import {
  ensureSiteTemplateRecord,
  extractSelectedTemplateSlugFromBrandConfig,
  upsertTenantSiteConfigWithFallback,
} from "@/lib/waas/templates/site-template-db";

// ---------------------------------------------------------------------------
// Step 4 (PR #94): Save Template Selection
// Persists the client's chosen template slug on both `tenants.brand_config`
// (schema-resilient source) and `tenant_site_config` (with `template_id`
// linked to `site_templates`, auto-seeding registered PR #92 templates when
// absent instead of overwriting the user's pick with "default").
// Called after Step 3 (Brand Identity) before Step 5 (Integrations).
// ---------------------------------------------------------------------------

export async function saveOnboardingStepTemplate(
  tenantId: string,
  data: OnboardingStepTemplateData,
  /** The proof step 1 issued for this tenant. */
  onboardingProof?: string | null,
): Promise<ActionResult> {
  try {
    // A tenant ID alone is not enough: needs the proof issued at step 1.
    if (!verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const supabase = getRawClient();
    const now = new Date().toISOString();

    const matchedTemplate = findTemplateBySlug(data.selected_template_slug);
    if (!matchedTemplate) {
      return { success: false, error: "Please select a valid template." };
    }
    const requestedSlug = matchedTemplate.slug;

    // 1. Always persist the chosen template slug onto `tenants.brand_config`
    //    so it survives even if `site_templates` or `tenant_site_config` has
    //    schema/FK gaps in an environment.
    const { data: tenantSnapshot, error: snapshotError } = await supabase
      .from("tenants")
      .select("brand_config")
      .eq("id", tenantId)
      .single();

    if (snapshotError || !tenantSnapshot) {
      return {
        success: false,
        error: snapshotError?.message ?? "Tenant not found.",
      };
    }

    const rawBrandConfig = (
      tenantSnapshot as { brand_config?: unknown }
    ).brand_config;
    const existingBrandConfig =
      rawBrandConfig &&
      typeof rawBrandConfig === "object" &&
      !Array.isArray(rawBrandConfig)
        ? (rawBrandConfig as Record<string, unknown>)
        : {};

    const { error: tenantUpdateError } = await updateTenantWithFallback(
      supabase,
      tenantId,
      {
        brand_config: {
          ...existingBrandConfig,
          selected_template_slug: requestedSlug,
          selected_template_at: now,
        },
        onboarding_step: 4,
        updated_at: now,
      },
    );
    if (tenantUpdateError) {
      return { success: false, error: tenantUpdateError.message };
    }

    // 2. Ensure the selected template exists in `site_templates` (auto-seeding
    //    PR #92 templates from TEMPLATE_REGISTRY when missing) so we link the
    //    real `template_id` and NEVER fall back to "default".
    const templateRecord = await ensureSiteTemplateRecord(
      supabase,
      requestedSlug,
    );

    const upsertPayload: Record<string, unknown> = {
      tenant_id: tenantId,
      client_selected_template_slug: requestedSlug,
      client_selected_at: now,
      updated_at: now,
    };

    if (templateRecord?.id) {
      upsertPayload.template_id = templateRecord.id;
    }

    const { error: configError } = await upsertTenantSiteConfigWithFallback(
      supabase,
      upsertPayload,
    );

    if (configError) {
      return { success: false, error: configError.message };
    }

    return { success: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Step 5: Save Integrations + Submit (final step)
// ---------------------------------------------------------------------------

/** What the customer is told about the confirmation email after submitting. */
export interface OnboardingSubmitResult {
  reviewToken: string;
  /** True only when the email was really handed to a provider. */
  emailSent: boolean;
  /** Address the email went to, only when emailSent is true. */
  emailRecipient: string | null;
}

function asPlainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function firstNonEmptyText(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return null;
}

export async function saveOnboardingStep4(
  tenantId: string,
  data: OnboardingStep4Data,
  packageTier: WaasPackageTier = "standard",
  /** The proof step 1 issued when it created this tenant. */
  onboardingProof?: string | null,
  /** Optional Step 4 template slug passed as belt-and-suspenders propagation. */
  selectedTemplateSlug?: string | null,
): Promise<ActionResult<OnboardingSubmitResult>> {
  try {
    // A tenant ID alone is not enough: without the proof issued to this
    // browser session at step 1, nothing is read, written or returned.
    if (!verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const supabase = getRawClient();

    const { data: tenant } = await supabase
      .from("tenants")
      .select("brand_config, submitted_by_email")
      .eq("id", tenantId)
      .single();

    const existingConfig =
      (tenant as { brand_config: Record<string, unknown> } | null)
        ?.brand_config ?? {};

    // Abuse guard (F8): each submit starts a build and sends an email, so cap
    // completed submissions per creator IP and per email. A retry of this same
    // tenant never counts against itself.
    const submitVerdict = checkOnboardingSubmit({
      ip: await countTenants(supabase, "ip", {
        ipHash: readStoredIpHash(existingConfig),
        completedOnly: true,
        excludeTenantId: tenantId,
      }),
      email: await countTenants(supabase, "email", {
        email:
          (tenant as { submitted_by_email?: string | null } | null)
            ?.submitted_by_email ?? null,
        completedOnly: true,
        excludeTenantId: tenantId,
      }),
    });
    if (submitVerdict === "rate_limited") {
      return { success: false, error: ONBOARDING_RATE_ERROR };
    }

    const persistedTemplateSlug =
      findTemplateBySlug(selectedTemplateSlug)?.slug ??
      extractSelectedTemplateSlugFromBrandConfig(existingConfig);

    const dataRecord = asPlainObject(data);
    const existingContact = asPlainObject(existingConfig.contact);
    const existingIntake = asPlainObject(existingConfig.intake_profile);
    const existingSeo = asPlainObject(existingConfig.seo);

    const persistedHours = firstNonEmptyText(
      dataRecord.business_hours,
      dataRecord.operating_hours,
      existingConfig.operating_hours,
      existingConfig.business_hours,
      existingConfig.hours,
      existingContact.operating_hours,
      existingContact.business_hours,
      existingContact.hours,
      existingIntake.operating_hours,
      existingIntake.business_hours,
      existingIntake.hours,
    );

    const persistedServiceArea = firstNonEmptyText(
      data.service_area,
      existingConfig.service_area,
      existingSeo.service_area,
      existingContact.service_area,
    );

    // Preserve structured JSON-LD OpeningHoursSpecification arrays if already
    // present on `brand_config.operating_hours`.
    const existingHasStructuredHours = Array.isArray(
      existingConfig.operating_hours,
    );

    const updatedBrandConfig = {
      ...existingConfig,
      ...(persistedTemplateSlug
        ? { selected_template_slug: persistedTemplateSlug }
        : {}),
      ...(persistedHours
        ? {
            business_hours: persistedHours,
            ...(!existingHasStructuredHours
              ? { operating_hours: persistedHours }
              : {}),
          }
        : {}),
      service_area: persistedServiceArea,
      tone: data.tone || null,
      fonts: {
        ...(typeof existingConfig.fonts === "object" && existingConfig.fonts
          ? (existingConfig.fonts as Record<string, unknown>)
          : {}),
        preference: data.font_preference || null,
      },
      seo: {
        target_keywords: data.target_keywords || null,
        service_area: persistedServiceArea,
        key_phrases: data.key_phrases || null,
      },
      content: {
        usp: data.usp,
        value_propositions: data.value_propositions || null,
        about_narrative: data.about_narrative || null,
        primary_cta: data.primary_cta || null,
      },
      assets: {
        hero_image_preference: data.hero_image_preference || null,
      },
      inspiration: {
        urls: data.inspiration_urls || null,
      },
      functionality: {
        contact_form: data.functionality_contact_form ?? true,
        booking: data.functionality_booking ?? true,
        gallery: data.functionality_gallery ?? false,
        ecommerce: data.functionality_ecommerce ?? false,
        blog: data.functionality_blog ?? false,
      },
    };

    // Create the client review token BEFORE the tenant is marked complete.
    // If the token cannot be stored we stop here with the tenant still in
    // onboarding, so a failed submit never leaves a pending_review tenant
    // without a portal link. The call is idempotent, so the customer can retry.
    const tokenResult = await ensureClientReviewToken(tenantId);
    if (!tokenResult.success || !tokenResult.data) {
      console.error(
        `[WaaS] Onboarding submit stopped: no review token for tenant ${tenantId}`,
      );
      return {
        success: false,
        error:
          "Your submission did not go through and your answers were not saved. Please try submitting again.",
      };
    }
    const reviewToken = tokenResult.data;

    const { error } = await updateTenantWithFallback(supabase, tenantId, {
      calendly_url: data.calendly_url || null,
      financing_enabled: data.financing_enabled,
      usp: data.usp || null,
      brand_config: updatedBrandConfig,
      package_tier: packageTier,
      status: "pending_review",
      onboarding_step: 5,
      onboarding_completed: true,
      onboarding_completed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    if (error) return { success: false, error: error.message };

    // Funnel stage: submitted. Best-effort and idempotent; before migration 037
    // the column does not exist and this reports column_missing, never failing
    // the submit.
    const funnelResult = await advanceFunnelStage(
      supabase,
      tenantId,
      "onboarded",
    );
    if (!funnelResult.ok) {
      console.warn(
        `[WaaS] funnel stage onboarded not recorded for tenant ${tenantId}: ${funnelResult.reason}`,
      );
    }


    // Populate SEO defaults (meta_title, meta_description, og_image_url)
    // Only if they are not already set in tenant_site_config
    const { data: freshTenant } = await supabase
      .from("tenants")
      .select("*")
      .eq("id", tenantId)
      .single();

    if (freshTenant) {
      const tenantRow = freshTenant as WaasTenant;

      // Get current site config to check what's already set
      const { data: siteConfig } = await supabase
        .from("tenant_site_config")
        .select("meta_title, meta_description, og_image_url")
        .eq("tenant_id", tenantId)
        .single();

      const configRow = (siteConfig as Record<string, unknown> | null) ?? {};

      // Generate defaults
      const seoDefaults = generateSeoDefaults(tenantRow);

      // Only upsert if values are not already set (null or empty)
      const metaTitleToSet =
        typeof configRow.meta_title === "string" &&
        configRow.meta_title.trim().length > 0
          ? undefined
          : seoDefaults.meta_title;
      const metaDescriptionToSet =
        typeof configRow.meta_description === "string" &&
        configRow.meta_description.trim().length > 0
          ? undefined
          : seoDefaults.meta_description;
      const ogImageUrlToSet =
        typeof configRow.og_image_url === "string" &&
        configRow.og_image_url.trim().length > 0
          ? undefined
          : seoDefaults.og_image_url;

      // Build upsert payload with only non-undefined values
      const upsertPayload: Record<string, unknown> = {
        tenant_id: tenantId,
        updated_at: new Date().toISOString(),
      };

      if (persistedTemplateSlug) {
        upsertPayload.client_selected_template_slug = persistedTemplateSlug;
        const tplRecord = await ensureSiteTemplateRecord(
          supabase,
          persistedTemplateSlug,
        );
        if (tplRecord?.id) {
          upsertPayload.template_id = tplRecord.id;
        }
      }

      if (metaTitleToSet !== undefined) {
        upsertPayload.meta_title = metaTitleToSet;
      }
      if (metaDescriptionToSet !== undefined) {
        upsertPayload.meta_description = metaDescriptionToSet;
      }
      if (ogImageUrlToSet !== undefined) {
        upsertPayload.og_image_url = ogImageUrlToSet;
      }

      // Only upsert if we have something to set
      if (Object.keys(upsertPayload).length > 2) {
        const { error: upsertError } = await upsertTenantSiteConfigWithFallback(
          supabase,
          upsertPayload,
        );

        if (upsertError) {
          console.warn(
            `Failed to populate SEO/template defaults: ${upsertError.message}`,
          );
        }
      }
    }

    // Initial site build. Run it with Next's after() so it executes once the
    // response has been sent and the serverless function is kept alive until
    // it settles. A bare `void promise` here was cut off when the function
    // froze, which left tenants with no site variant. Tier 1 (deterministic)
    // completes first; Tier 2 (Gemini) is awaited via the returned
    // tier2Promise inside the same after() callback.
    if (freshTenant) {
      const tenantForBuild = freshTenant as WaasTenant;
      after(async () => {
        try {
          const build = await generateInitialSiteFromTemplate(
            tenantId,
            tenantForBuild,
          );
          if (!build.tier1Success) {
            console.error(
              `[WaaS] Initial site build failed for tenant ${tenantId}: ${build.message ?? "unknown"}`,
            );
          }
          await build.tier2Promise;
        } catch (buildErr) {
          console.error(
            `[WaaS] Initial site build threw for tenant ${tenantId}:`,
            buildErr,
          );
        }
      });
    }

    // Confirmation email. Awaited so the success page can say truthfully
    // whether it went out. A failure here never fails the submit: the answers
    // are saved and the portal link is shown on the success page either way.
    // The outcome is recorded in notification_log (status failed/sent).
    let emailSent = false;
    let emailRecipient: string | null = null;
    try {
      const t = freshTenant as WaasTenant | null;
      const recipient =
        t?.submitted_by_email?.trim() ||
        t?.brand_config?.contact?.email?.trim() ||
        null;
      const planLabel = packageTier.charAt(0).toUpperCase() + packageTier.slice(1);
      const result = await sendTenantNotification({
        type: "onboarding_submitted",
        tenantId,
        recipientEmail: recipient ?? undefined,
        data: {
          businessName: t?.brand_config?.business_name ?? t?.legal_name ?? undefined,
          planLabel,
          clientPortalUrl: getPortalUrl(reviewToken) ?? undefined,
        },
        dedupKey: `onboarding_submitted:${tenantId}`,
        dedupWindowHours: 24,
        // SendGrid only, even if a Resend key is ever added.
        onlyProvider: "sendgrid",
        // Atomic claim: two submits in flight can never both send.
        claimDedup: true,
      });
      // Delivered only when a real provider took it. A log-only "send" does
      // not count. A dedup skip counts only because dedup now ignores log-only
      // rows, so a skip means a real email already went out in the window. A
      // lost claim means another submit is sending it right now: not confirmed
      // here, so the page says it is on its way rather than "sent".
      const delivered =
        (result.sent && result.provider !== "log_only") ||
        (result.skipped && !result.claimLost && !result.error);
      emailSent = delivered;
      emailRecipient = delivered ? recipient : null;
      if (!delivered) {
        console.error(
          `[WaaS] onboarding_submitted email NOT sent for tenant ${tenantId}: ${result.error ?? `provider ${result.provider}`}`,
        );
      }
    } catch (mailErr) {
      console.error(
        `[WaaS] onboarding_submitted email threw for tenant ${tenantId}:`,
        mailErr,
      );
    }

    revalidatePath("/admin/dashboard");
    return { success: true, data: { reviewToken, emailSent, emailRecipient } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}

// ---------------------------------------------------------------------------
// Get Supabase Storage upload URL (for logo upload from client)
// Returns the public URL after upload
// ---------------------------------------------------------------------------

export async function getLogoUploadPath(
  tenantId: string,
  fileName: string,
  /** The proof step 1 issued for this tenant. */
  onboardingProof?: string | null,
): Promise<ActionResult<{ uploadPath: string; publicUrl: string }>> {
  try {
    // A tenant ID alone is not enough: needs the proof issued at step 1.
    if (!verifyOnboardingProof(tenantId, onboardingProof)) {
      return { success: false, error: ONBOARDING_SESSION_ERROR };
    }
    const url = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
    if (!url) throw new Error("NEXT_PUBLIC_WAAS_SUPABASE_URL not set");

    const supabase = getRawClient();
    const { error: bucketError } = await ensureLogosBucket(supabase);
    if (bucketError) {
      return { success: false, error: bucketError.message };
    }

    const ext = fileName.split(".").pop() ?? "png";
    // FIX #4: Add cache-busting timestamp to prevent stale logo caching after re-upload
    const uploadPath = `${tenantId}/logo-${Date.now()}.${ext}`;
    const publicUrl = `${url}/storage/v1/object/public/logos/${uploadPath}`;

    return { success: true, data: { uploadPath, publicUrl } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unknown error";
    return { success: false, error: msg };
  }
}
