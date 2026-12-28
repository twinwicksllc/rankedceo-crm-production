"use client";

// =============================================================================
// RankedCEO Website Builder — Multi-Step Onboarding Flow (Client Component)
// React Hook Form + Zod, 5 steps, state-managed, glassmorphism dark theme
//
// Step 1: Business Identity   (legal name, trade, address, email)
// Step 2: Domain Wishlist     (domain preferences)
// Step 3: Brand Identity      (logo, colors)
// Step 4: Template Selection  (PR #94 — picks from 10 templates)
// Step 5: Integrations        (Calendly, USP, financing, functionality flags)
// After step 5 the site is built and the client arranges and edits it in the
// portal (Edit and Layout tabs); there is no layout step in onboarding (DEC-0036).
// =============================================================================

import React, { useState, useCallback, useEffect, useRef } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AdvantagePointHeader } from "@/components/advantagepoint/header";
import { StepBusinessIdentity } from "./steps/step-business-identity";
import { StepDomainWishlist } from "./steps/step-domain-wishlist";
import { StepBrandIdentity } from "./steps/step-brand-identity";
import { StepTemplateSelection } from "./steps/step-template-selection";
import { StepIntegrations } from "./steps/step-integrations";
import { OnboardingSuccess } from "./onboarding-success";
import {
  saveOnboardingStep1,
  saveOnboardingStep2,
  saveOnboardingStep3,
  saveOnboardingStepTemplate,
  saveOnboardingStep4,
} from "@/lib/waas/actions/onboarding";
import type { DomainWishlistItem, WaasPackageTier } from "@/lib/waas/types";
import { getRecommendedTemplateSlugs } from "@/lib/waas/templates/registry";
import { getAuditFunnelProperties } from "@/lib/analytics/audit-funnel";
import { trackEvent } from "@/lib/analytics/track-event";

// ---------------------------------------------------------------------------
// Zod Schemas
// ---------------------------------------------------------------------------

export const step1Schema = z
  .object({
    legal_name: z
      .string()
      .min(2, "Business name must be at least 2 characters"),
    physical_address: z.string().min(5, "Please enter a valid address"),
    city: z.string().min(2, "City is required"),
    state: z.string().min(2, "State is required"),
    zip: z.string().regex(/^\d{5}(-\d{4})?$/, "Enter a valid ZIP code"),
    primary_trade: z.string().min(2, "Please select your primary trade"),
    primary_trade_other: z
      .string()
      .max(80, "Keep it under 80 characters")
      .optional()
      .or(z.literal("")),
    email: z.string().email("Please enter a valid email address"),
    // Optional fields — can be filled later in the client portal
    tagline: z
      .string()
      .max(120, "Keep it under 120 characters")
      .optional()
      .or(z.literal("")),
    business_type: z
      .string()
      .max(100, "Keep it under 100 characters")
      .optional()
      .or(z.literal("")),
    phone: z
      .string()
      .max(25, "Keep it under 25 characters")
      .optional()
      .or(z.literal("")),
    services_offered: z
      .string()
      .max(500, "Keep it under 500 characters")
      .optional()
      .or(z.literal("")),
    business_hours: z
      .string()
      .max(300, "Keep it under 300 characters")
      .optional()
      .or(z.literal("")),
    target_audience: z
      .string()
      .max(300, "Keep it under 300 characters")
      .optional()
      .or(z.literal("")),
  })
  .superRefine((data, ctx) => {
    if (
      data.primary_trade === "Other" &&
      !(data.primary_trade_other ?? "").trim()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Please enter your industry type.",
        path: ["primary_trade_other"],
      });
    }
  });

export const step5Schema = z.object({
  calendly_url: z.string().url("Please enter a valid URL").or(z.literal("")),
  financing_enabled: z.boolean(),
  usp: z
    .string()
    .min(
      10,
      "Please describe what makes your business unique (min 10 characters)",
    )
    .max(500, "Keep it under 500 characters"),
  value_propositions: z
    .string()
    .max(800, "Keep it under 800 characters")
    .optional()
    .or(z.literal("")),
  about_narrative: z
    .string()
    .max(1200, "Keep it under 1200 characters")
    .optional()
    .or(z.literal("")),
  primary_cta: z
    .string()
    .max(120, "Keep it under 120 characters")
    .optional()
    .or(z.literal("")),
  target_keywords: z
    .string()
    .max(500, "Keep it under 500 characters")
    .optional()
    .or(z.literal("")),
  service_area: z
    .string()
    .max(300, "Keep it under 300 characters")
    .optional()
    .or(z.literal("")),
  tone: z
    .string()
    .max(80, "Keep it under 80 characters")
    .optional()
    .or(z.literal("")),
  font_preference: z
    .string()
    .max(80, "Keep it under 80 characters")
    .optional()
    .or(z.literal("")),
  hero_image_preference: z
    .string()
    .max(80, "Keep it under 80 characters")
    .optional()
    .or(z.literal("")),
  inspiration_urls: z
    .string()
    .max(1000, "Keep it under 1000 characters")
    .optional()
    .or(z.literal("")),
  key_phrases: z
    .string()
    .max(500, "Keep it under 500 characters")
    .optional()
    .or(z.literal("")),
  functionality_contact_form: z.boolean(),
  functionality_booking: z.boolean(),
  functionality_gallery: z.boolean(),
  functionality_ecommerce: z.boolean(),
  functionality_blog: z.boolean(),
});

export type Step1FormData = z.infer<typeof step1Schema>;
// Step 5 schema mirrors what was previously called step4Schema for backwards compat
export type Step4FormData = z.infer<typeof step5Schema>;

/**
 * Build the Step 5 submission payload, carrying Step 1's `business_hours`
 * forward as belt-and-suspenders propagation alongside Step 5's `service_area`
 * so `saveOnboardingStep4` always persists both into `brand_config`.
 */
export function buildOnboardingStep5Payload(
  data: Step4FormData,
  step1BusinessHours?: string | null,
): Step4FormData & { business_hours?: string } {
  const trimmedHours =
    typeof step1BusinessHours === "string" ? step1BusinessHours.trim() : "";
  return trimmedHours ? { ...data, business_hours: trimmedHours } : data;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface OnboardingFlowProps {
  auditId?: string | null;
  initialTier?: WaasPackageTier;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function OnboardingFlow({
  auditId,
  initialTier = "standard",
}: OnboardingFlowProps) {
  const [currentStep, setCurrentStep] = useState(1);
  // Active audit link for this session; cleared only if the user explicitly
  // clicks "Onboarding a different business? Clear pre-fill". The server-side
  // identity guard in `saveOnboardingStep1` enforces cross-contamination
  // protection while preserving audit provenance for admin.
  const [activeAuditId, setActiveAuditId] = useState<string | null>(
    auditId ?? null,
  );
  const [tenantId, setTenantId] = useState<string | null>(null);
  // Issued by step 1 with the new tenant; the server requires it from step 4 on.
  const [onboardingProof, setOnboardingProof] = useState<string | null>(null);
  // Abuse guard (F8): honeypot value and when the form was first shown.
  const [honeypot, setHoneypot] = useState("");
  const [shownAt] = useState(() => Date.now());
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The answers of a failed final submit; the banner then offers "Try again".
  const [retryData, setRetryData] = useState<Step4FormData | null>(null);
  const [completed, setCompleted] = useState(false);
  const [reviewToken, setReviewToken] = useState<string | null>(null);
  const [emailSent, setEmailSent] = useState(false);
  const [emailRecipient, setEmailRecipient] = useState<string | null>(null);

  // Step 2 state (managed outside RHF — complex array)
  const [domains, setDomains] = useState<DomainWishlistItem[]>([]);

  // Step 3 state (logo + colors)
  const [primaryColor, setPrimaryColor] = useState("#2563EB");
  const [secondaryColor, setSecondaryColor] = useState("#1E40AF");
  const [textColor, setTextColor] = useState("#111827");
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [businessName, setBusinessName] = useState("");

  // Step 4 state (PR #94 — template selection)
  const [selectedTemplateSlug, setSelectedTemplateSlug] = useState<
    string | null
  >(null);
  // Tracks the last template slug confirmed persisted to the server by Step 4.
  const persistedTemplateSlugRef = useRef<string | null>(null);
  // primaryTrade captured from Step 1 for use in Step 4 recommendations
  const [primaryTrade, setPrimaryTrade] = useState<string | null>(null);

  const trackedSteps = useRef<Set<number>>(new Set());
  const trackingContext = useRef<
    Record<string, string | number | boolean | null | undefined>
  >({});

  const TOTAL_STEPS = 5;

  useEffect(() => {
    trackingContext.current = getAuditFunnelProperties(
      new URLSearchParams(window.location.search),
      auditId,
    );

    trackEvent("audit_onboarding_started", {
      ...trackingContext.current,
      tier: initialTier,
      hasAuditId: Boolean(auditId),
    });
  }, [auditId, initialTier]);

  useEffect(() => {
    if (trackedSteps.current.has(currentStep)) return;
    trackedSteps.current.add(currentStep);
    trackEvent("audit_onboarding_step_viewed", {
      ...trackingContext.current,
      step: currentStep,
      stepName: ["business", "domains", "brand", "template", "integrations"][
        currentStep - 1
      ],
      tier: initialTier,
      hasAuditId: Boolean(auditId),
    });
  }, [auditId, currentStep, initialTier]);

  // Step 1 form
  const step1Form = useForm<Step1FormData>({
    resolver: zodResolver(step1Schema),
    defaultValues: {
      legal_name: "",
      physical_address: "",
      city: "",
      state: "",
      zip: "",
      primary_trade: "",
      primary_trade_other: "",
      email: "",
      tagline: "",
      business_type: "",
      phone: "",
      services_offered: "",
      business_hours: "",
      target_audience: "",
    },
  });

  // Step 5 form (previously step4Form — named step4Form for internal compat)
  const step4Form = useForm<Step4FormData>({
    resolver: zodResolver(step5Schema),
    defaultValues: {
      calendly_url: "",
      financing_enabled: false,
      usp: "",
      value_propositions: "",
      about_narrative: "",
      primary_cta: "Book My Free Strategy Call",
      target_keywords: "",
      service_area: "",
      tone: "Professional",
      font_preference: "Modern",
      hero_image_preference: "Generate for me",
      inspiration_urls: "",
      key_phrases: "",
      functionality_contact_form: true,
      functionality_booking: true,
      functionality_gallery: false,
      functionality_ecommerce: false,
      functionality_blog: false,
    },
  });

  const handleError = useCallback(
    (msg: string) => {
      trackEvent("audit_onboarding_error", {
        ...trackingContext.current,
        step: currentStep,
        message: msg,
      });
      setError(msg);
      setIsLoading(false);
    },
    [currentStep],
  );

  // ---------------------------------------------------------------------------
  // Step handlers
  // ---------------------------------------------------------------------------

  const handleStep1Submit = async (data: Step1FormData) => {
    setIsLoading(true);
    setError(null);
    setBusinessName(data.legal_name);

    const resolvedPrimaryTrade =
      data.primary_trade === "Other"
        ? (data.primary_trade_other ?? "").trim()
        : data.primary_trade;

    // Capture trade for Step 4 template recommendations and Step 5 placeholders
    setPrimaryTrade(resolvedPrimaryTrade || null);

    // Forward `activeAuditId` (null only when the user explicitly clicked
    // "Clear pre-fill") so the server-side `extractAuditDataForPreFill` guard
    // enforces cross-contamination protection (detaching `source_audit_id` and
    // blocking audit enhancements on business mismatch) while preserving
    // admin provenance (`origin_audit_id`) and F8 per-audit rate limiting.
    const result = await saveOnboardingStep1(
      tenantId,
      {
        legal_name: data.legal_name,
        physical_address: data.physical_address,
        city: data.city,
        state: data.state,
        zip: data.zip,
        primary_trade: resolvedPrimaryTrade,
        tagline: data.tagline,
        business_type: data.business_type,
        phone: data.phone,
        services_offered: data.services_offered,
        business_hours: data.business_hours,
        target_audience: data.target_audience,
      },
      activeAuditId,
      data.email,
      onboardingProof,
      { website: honeypot, shownAt },
    );

    if (!result.success || !result.data) {
      handleError(result.error ?? "Failed to save. Please try again.");
      return;
    }

    setTenantId(result.data.tenantId);
    setOnboardingProof(result.data.onboardingProof);
    setIsLoading(false);
    trackEvent("audit_onboarding_step_completed", {
      ...trackingContext.current,
      step: 1,
      stepName: "business",
      tenantCreated: true,
      hasAuditId: Boolean(auditId),
      tier: initialTier,
    });
    setCurrentStep(2);
  };

  const handleStep2Next = async () => {
    if (!tenantId) {
      handleError("Session expired. Please refresh.");
      return;
    }
    if (domains.length === 0) {
      setError("Please add at least one domain preference.");
      return;
    }
    setIsLoading(true);
    setError(null);

    const result = await saveOnboardingStep2(tenantId, { domains }, onboardingProof);
    if (!result.success) {
      handleError(result.error ?? "Failed to save domains.");
      return;
    }

    setIsLoading(false);
    trackEvent("audit_onboarding_step_completed", {
      ...trackingContext.current,
      step: 2,
      stepName: "domains",
      domainCount: domains.length,
      tier: initialTier,
    });
    setCurrentStep(3);
  };

  const handleStep3Next = async () => {
    if (!tenantId) {
      handleError("Session expired. Please refresh.");
      return;
    }
    setIsLoading(true);
    setError(null);

    const result = await saveOnboardingStep3(
      tenantId,
      primaryColor,
      secondaryColor,
      textColor,
      logoUrl,
      businessName,
      onboardingProof,
    );
    if (!result.success) {
      handleError(result.error ?? "Failed to save brand.");
      return;
    }

    setIsLoading(false);
    trackEvent("audit_onboarding_step_completed", {
      ...trackingContext.current,
      step: 3,
      stepName: "brand",
      hasLogo: Boolean(logoUrl),
      tier: initialTier,
    });
    setCurrentStep(4);
  };

  // PR #94 — Step 4: Template selection
  const handleStep4Next = async (explicitSlug?: string) => {
    if (!tenantId) {
      handleError("Session expired. Please refresh.");
      return;
    }
    setIsLoading(true);
    setError(null);

    // Auto-select the #1 recommended template if user never explicitly picked
    const slugToSave =
      explicitSlug ??
      selectedTemplateSlug ??
      getRecommendedTemplateSlugs(primaryTrade)[0];
    if (slugToSave !== selectedTemplateSlug) {
      setSelectedTemplateSlug(slugToSave);
    }

    const result = await saveOnboardingStepTemplate(
      tenantId,
      { selected_template_slug: slugToSave },
      onboardingProof,
    );

    // Non-blocking: if schema not yet migrated, still advance (Step 5 retries template sync)
    if (result.success) {
      persistedTemplateSlugRef.current = slugToSave;
    } else {
      console.warn(
        "[Onboarding] saveOnboardingStepTemplate error (non-blocking):",
        result.error,
      );
    }

    setIsLoading(false);
    trackEvent("audit_onboarding_step_completed", {
      ...trackingContext.current,
      step: 4,
      stepName: "template",
      templateSlug: slugToSave,
      wasAutoSelected: !explicitSlug && !selectedTemplateSlug,
      tier: initialTier,
    });
    setCurrentStep(5);
  };

  // Step 5: Save integrations and mark onboarding complete
  const handleStep5Submit = async (data: Step4FormData) => {
    if (!tenantId) {
      handleError("Session expired. Please refresh.");
      return;
    }
    setIsLoading(true);
    setError(null);
    setRetryData(null);

    // The answers stay in the form (this step stays mounted), and the action is
    // idempotent, so a failed submit can be retried as is. Never fall through
    // to the success screen without a stored portal token.
    let result: Awaited<ReturnType<typeof saveOnboardingStep4>>;
    try {
      if (
        selectedTemplateSlug &&
        persistedTemplateSlugRef.current !== selectedTemplateSlug
      ) {
        const templateSync = await saveOnboardingStepTemplate(
          tenantId,
          { selected_template_slug: selectedTemplateSlug },
          onboardingProof,
        );
        if (templateSync.success) {
          persistedTemplateSlugRef.current = selectedTemplateSlug;
        } else {
          console.warn(
            "[Onboarding] Step 5 template sync error (non-blocking):",
            templateSync.error,
          );
        }
      }
      const submitPayload = buildOnboardingStep5Payload(
        data,
        step1Form.getValues("business_hours"),
      );
      result = await saveOnboardingStep4(
        tenantId,
        submitPayload,
        initialTier,
        onboardingProof,
        selectedTemplateSlug,
      );
    } catch {
      setRetryData(data);
      handleError(
        "We couldn't submit your answers. Please check your connection and try again.",
      );
      return;
    }
    if (!result.success || !result.data?.reviewToken) {
      setRetryData(data);
      handleError(
        result.success
          ? "Your submission did not go through and your answers were not saved. Please try submitting again."
          : (result.error ?? "Failed to save integrations."),
      );
      return;
    }

    setReviewToken(result.data.reviewToken);
    setEmailSent(result.data.emailSent);
    setEmailRecipient(result.data.emailRecipient);
    setIsLoading(false);
    trackEvent("audit_onboarding_step_completed", {
      ...trackingContext.current,
      step: 5,
      stepName: "integrations",
      calendlyConnected: Boolean(data.calendly_url),
      financingEnabled: data.financing_enabled,
      templateSlug: selectedTemplateSlug,
      tier: initialTier,
    });
    trackEvent("audit_onboarding_completed", {
      ...trackingContext.current,
      tier: initialTier,
      hasAuditId: Boolean(auditId),
      tenantId,
      templateSlug: selectedTemplateSlug,
    });
    setCompleted(true);
  };

  const goBack = () => {
    setError(null);
    trackEvent("audit_onboarding_back_clicked", {
      ...trackingContext.current,
      fromStep: currentStep,
      toStep: Math.max(1, currentStep - 1),
      tier: initialTier,
    });
    setCurrentStep((s) => Math.max(1, s - 1));
  };

  // ---------------------------------------------------------------------------
  // Success state
  // ---------------------------------------------------------------------------

  if (completed) {
    return (
      <OnboardingSuccess
        businessName={businessName}
        tier={initialTier}
        reviewToken={reviewToken}
        emailSent={emailSent}
        emailRecipient={emailRecipient}
      />
    );
  }

  // ---------------------------------------------------------------------------
  // Step labels for progress indicator
  // ---------------------------------------------------------------------------

  const stepLabels = [
    "Business",
    "Domains",
    "Brand",
    "Template",
    "Integrations",
  ];

  return (
    <div className="flex flex-col flex-1">
      <AdvantagePointHeader
        variant="onboarding"
        step={currentStep}
        totalSteps={TOTAL_STEPS}
      />

      {/* Mobile step label */}
      <div className="sm:hidden flex items-center gap-2 px-4 pt-4">
        <div className="h-5 w-5 rounded-full bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center text-white text-[10px] font-bold">
          {currentStep}
        </div>
        <span className="text-slate-600 dark:text-white/60 text-sm font-medium">
          Step {currentStep} of {TOTAL_STEPS}: {stepLabels[currentStep - 1]}
        </span>
      </div>

      {/* Honeypot: invisible to people, tempting to bots. */}
      <div
        aria-hidden="true"
        style={{ position: "absolute", left: "-10000px", width: 1, height: 1, overflow: "hidden" }}
      >
        <label htmlFor="onboarding-fax">Leave this field empty</label>
        <input
          id="onboarding-fax"
          name="fax_number"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => setHoneypot(e.target.value)}
        />
      </div>

      {/* Main content area */}
      <div className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-8 sm:py-12">
        <div className="w-full max-w-2xl">
          {/* Step progress dots (desktop) */}
          <div className="hidden sm:flex items-center gap-3 mb-8">
            {stepLabels.map((label, i) => (
              <React.Fragment key={label}>
                <div className="flex items-center gap-2">
                  <div
                    className={`flex items-center justify-center w-8 h-8 rounded-full text-sm font-bold transition-all duration-300 ${
                      i + 1 < currentStep
                        ? "bg-blue-500 text-white"
                        : i + 1 === currentStep
                          ? "bg-gradient-to-br from-blue-500 to-violet-600 text-white shadow-lg shadow-blue-500/30"
                          : "bg-slate-200 dark:bg-white/10 text-slate-400 dark:text-white/30"
                    }`}
                  >
                    {i + 1 < currentStep ? (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 14 14"
                        fill="none"
                      >
                        <path
                          d="M2 7l3.5 3.5L12 3"
                          stroke="white"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      i + 1
                    )}
                  </div>
                  <span
                    className={`text-sm font-medium transition-colors ${
                      i + 1 === currentStep
                        ? "text-slate-900 dark:text-white"
                        : "text-slate-500 dark:text-white/30"
                    }`}
                  >
                    {label}
                  </span>
                </div>
                {i < stepLabels.length - 1 && (
                  <div
                    className={`flex-1 h-px transition-all duration-500 ${
                      i + 1 < currentStep
                        ? "bg-blue-500"
                        : "bg-slate-300 dark:bg-white/10"
                    }`}
                  />
                )}
              </React.Fragment>
            ))}
          </div>

          {/* Glass card */}
          <div className="rounded-2xl bg-white/90 dark:bg-white/5 border border-slate-200 dark:border-white/10 backdrop-blur-xl shadow-2xl overflow-hidden">
            {/* Error banner */}
            {error && (
              <div className="flex items-center gap-3 px-6 py-3 bg-red-500/10 border-b border-red-500/20">
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  className="shrink-0"
                >
                  <circle
                    cx="8"
                    cy="8"
                    r="7"
                    stroke="#EF4444"
                    strokeWidth="1.5"
                  />
                  <path
                    d="M8 5v3.5M8 10.5v.5"
                    stroke="#EF4444"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <p className="text-red-400 text-sm">{error}</p>
                {retryData && (
                  <button
                    type="button"
                    onClick={() => void handleStep5Submit(retryData)}
                    disabled={isLoading}
                    className="ml-auto shrink-0 rounded-lg border border-red-400/40 px-3 py-1 text-xs font-medium text-red-300 hover:border-red-400 hover:text-red-200 disabled:opacity-50"
                  >
                    {isLoading ? "Trying again..." : "Try again"}
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss error"
                  onClick={() => {
                    setError(null);
                    setRetryData(null);
                  }}
                  className={`${retryData ? "" : "ml-auto "}text-red-400/60 hover:text-red-400`}
                >
                  ✕
                </button>
              </div>
            )}

            {/* Step content */}
            <div className="p-6 sm:p-8">
              {currentStep === 1 && (
                <StepBusinessIdentity
                  form={step1Form}
                  onSubmit={handleStep1Submit}
                  isLoading={isLoading}
                  auditId={activeAuditId}
                  onDetachAudit={() => {
                    setActiveAuditId(null);
                  }}
                />
              )}
              {currentStep === 2 && (
                <StepDomainWishlist
                  domains={domains}
                  setDomains={setDomains}
                  businessName={businessName}
                  primaryTrade={primaryTrade}
                  onNext={handleStep2Next}
                  onBack={goBack}
                  isLoading={isLoading}
                />
              )}
              {currentStep === 3 && (
                <StepBrandIdentity
                  tenantId={tenantId!}
                  businessName={businessName}
                  primaryColor={primaryColor}
                  setPrimaryColor={setPrimaryColor}
                  secondaryColor={secondaryColor}
                  setSecondaryColor={setSecondaryColor}
                  textColor={textColor}
                  setTextColor={setTextColor}
                  logoUrl={logoUrl}
                  setLogoUrl={setLogoUrl}
                  onNext={handleStep3Next}
                  onBack={goBack}
                  isLoading={isLoading}
                />
              )}
              {currentStep === 4 && (
                <StepTemplateSelection
                  primaryTrade={primaryTrade}
                  selectedSlug={selectedTemplateSlug}
                  setSelectedSlug={setSelectedTemplateSlug}
                  onNext={handleStep4Next}
                  onBack={goBack}
                  isLoading={isLoading}
                />
              )}
              {currentStep === 5 && (
                <StepIntegrations
                  form={step4Form}
                  primaryTrade={primaryTrade}
                  onSubmit={handleStep5Submit}
                  onBack={goBack}
                  isLoading={isLoading}
                />
              )}
            </div>
          </div>

          {/* Trust signals */}
          <div className="flex items-center justify-center gap-6 mt-6">
            {[
              "🔒 Secure & Private",
              "⚡ Built in 48 Hours",
              "🎯 Local SEO Optimized",
            ].map((signal) => (
              <span
                key={signal}
                className="text-slate-500 dark:text-white/25 text-xs font-medium"
              >
                {signal}
              </span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
