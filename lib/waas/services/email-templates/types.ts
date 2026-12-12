// lib/waas/services/email-templates/types.ts

export interface NotificationTemplateData {
  businessName?: string;
  businessTrade?: string; // For abandonment emails
  auditScore?: number; // For abandonment emails
  auditGrade?: string; // For abandonment emails
  topOpportunities?: string[]; // For abandonment emails
  getStartedUrl?: string; // For abandonment emails
  abandonmentStage?: "stage_1" | "stage_2" | "stage_3" | "stage_4"; // Abandonment email sequence stage
  auditId?: string; // Audit record ID (used for dedup tracking in notifications)
  variantIndex?: number;
  variantLabel?: string;
  variantCount?: number; // Total number of variants for this tenant
  domain?: string;
  domainStatus?: string;
  liveUrl?: string; // Full public URL of the live site
  siteTitle?: string; // SEO title of the site
  reviewUrl?: string;
  supportEmail?: string;
  adminNotes?: string;
  // For admin notifications
  tenantSlug?: string;
  editCount?: number;
  // Phase 8.3 — billing
  planLabel?: string; // e.g. 'Standard', 'Premium'
  planInterval?: string; // e.g. 'monthly', 'annual'
  planPrice?: string; // e.g. '$39/mo' or '$399/yr'
  portalUrl?: string; // Stripe Billing Portal URL
  /** Client portal link (waas host, built with getPortalUrl). Not the Stripe portal. */
  clientPortalUrl?: string;
  oldPlanLabel?: string; // For plan_changed
  newPlanLabel?: string; // For plan_changed
  // Task 9 — audit report ready email
  auditUrl?: string; // Deep link to web audit report
  pdfUrl?: string; // Direct PDF download link
  targetDomain?: string; // e.g. 'example.com'
  requestorName?: string; // e.g. 'Jane Smith'
  nationalCompetitorNote?: string; // Caveat when tracked competitors aren't local
  // Task 10 — prospect → tenant conversion
  createAccountUrl?: string; // Link to create account/tenant from audit
  // B5 — lead from the website's contact form (visitor-supplied: escape before use)
  leadName?: string;
  leadEmail?: string;
  leadPhone?: string;
  leadMessage?: string;
  leadService?: string;
  leadPageUrl?: string;
}
