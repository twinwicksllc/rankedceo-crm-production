// =============================================================================
// WaaS Template Registry — PR #92
// 10 templates covering the full range of local service business aesthetics.
//
// Each template specifies:
//   • Section layout + order + default config
//   • Aesthetic category + mood (for the template picker UI)
//   • Industry fit lists (drives "Recommended for you" shortlisting)
//   • SEO strategy (tells the AI generator how to weight keyword placement)
//   • schema.org types to emit (LocalBusiness, Plumber, etc.)
//   • Feature highlights (shown on template card, max 4 bullets)
//   • Preview palette (representative colours for card thumbnails)
//
// IMPORTANT: All section layouts are designed with SEO-first principles:
//   - Hero: H1 with location + trade keyword
//   - Services: H2 per service item (keyword-rich)
//   - About: H2 + structured NAP data
//   - FAQ: H2 + structured FAQ schema eligible content
//   - Trust: E-E-A-T signals (years in business, licences, reviews)
// =============================================================================

import type { SiteTemplate, SectionConfig } from "@/lib/waas/templates/types";

const NOW = new Date().toISOString();

// ---------------------------------------------------------------------------
// Helper — normalise section order so numbers are always sequential
// ---------------------------------------------------------------------------

function ordered(sections: SectionConfig[]): SectionConfig[] {
  return sections.map((s, i) => ({ ...s, order: i + 1 }));
}

// =============================================================================
// 1. MODERN MINIMAL
// Clean, whitespace-forward, professional. Universal default.
// SEO: local-service — location + trade H1, prominent NAP, reviews.
// =============================================================================

const modernSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "centered", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 4, maxAnswerWords: 60, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Fast Answers Before the Scroll",
      intro:
        "Concise, factual Q&A blocks designed for high-intent search and AI overview extraction.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "calm",
    },
    content: {
      eyebrow: "Fast Local Support",
      headline: "Mobile-First Service Grid for Everyday Urgency",
      subheadline:
        "Clear options, direct phone dispatch, and practical response windows for homeowners who need help without friction.",
      bottomCtaText:
        "Switch to emergency mode when service interruption cannot wait.",
      items: [
        {
          icon: "Dispatch",
          title: "Fast Intake",
          description:
            "One screen for triage details, symptoms, and immediate call routing.",
        },
        {
          icon: "Coverage",
          title: "Service Area Match",
          description:
            "Verify location fit first so response windows stay accurate.",
        },
        {
          icon: "Pricing",
          title: "Upfront Pricing",
          description:
            "Clear pricing visibility before technician assignment begins.",
        },
        {
          icon: "Follow-Up",
          title: "Status Confirmation",
          description:
            "Receive dispatch confirmation and expected arrival updates.",
        },
      ],
    },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  { section: "about", enabled: true, order: 0, config: {} },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "inline" },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  { section: "faq", enabled: false, order: 0, config: {} },
  { section: "how-it-works", enabled: false, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 2. BOLD IMPACT
// High-contrast, aggressive CTAs, dark accent sections.
// SEO: local-service + emergency — urgency + location signals, strong CTAs.
// =============================================================================

const boldSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "split", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 4, maxAnswerWords: 55, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Urgency Answers in Plain Terms",
      intro:
        "No filler, no fluff: direct Q&A content for fast decision-making under service urgency.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "signal",
    },
    content: {
      eyebrow: "Rapid Response Lane",
      headline: "High-Contrast Emergency Dispatch Grid",
      subheadline:
        "Built for speed-first visitors who need immediate triage, technician routing, and one-tap escalation.",
      bottomCtaText:
        "Emergency mode promotes your request to the front of dispatch.",
      items: [
        {
          icon: "Priority",
          title: "Escalation Intake",
          description:
            "Route critical failures to the first available dispatcher instantly.",
        },
        {
          icon: "Hazard",
          title: "Safety-First Triage",
          description:
            "Capture hazard indicators before technician deployment.",
        },
        {
          icon: "ETA",
          title: "Rapid ETA Window",
          description:
            "Display realistic fast-response windows for urgent calls.",
        },
        {
          icon: "Queue",
          title: "Priority Queue",
          description: "Emergency toggle moves requests into the urgency lane.",
        },
      ],
    },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 2, showIcons: true },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "full-width" },
  },
  { section: "how-it-works", enabled: true, order: 0, config: {} },
  { section: "financing", enabled: true, order: 0, config: {} },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "modal-trigger" },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  { section: "faq", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 3. TRUST FIRST
// Social proof-heavy, reviews + credentials up front.
// SEO: trust-authority — E-E-A-T signals, review schema, credentials.
// =============================================================================

const trustFirstSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "centered", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 5, maxAnswerWords: 65, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Trust-Centered Service Answers",
      intro:
        "Structured question-and-answer cards focused on accuracy, process clarity, and expectation setting.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "calm",
    },
    content: {
      eyebrow: "Trust-Led Dispatch",
      headline: "Answer-First Emergency Routing with Clear Expectations",
      subheadline:
        "Show clients exactly how quickly you respond, what dispatch includes, and how priority intake works.",
      bottomCtaText:
        "Use emergency mode for urgent failures that need same-window response.",
      items: [
        {
          icon: "Verified",
          title: "Structured Intake",
          description:
            "Clear, consistent handling from first contact through dispatch.",
        },
        {
          icon: "Scope",
          title: "Clear Scope Check",
          description:
            "Set expectations before arrival with concise triage prompts.",
        },
        {
          icon: "Window",
          title: "Real Response Window",
          description:
            "Share practical timing so customers can plan with confidence.",
        },
        {
          icon: "Assurance",
          title: "Follow-Through",
          description:
            "Post-dispatch confirmation reinforces reliability and trust.",
        },
      ],
    },
  },
  {
    section: "reviews",
    enabled: true,
    order: 0,
    config: { showNFC: true, variant: "prominent" },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  { section: "about", enabled: true, order: 0, config: {} },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "inline" },
  },
  { section: "faq", enabled: true, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 4. LOCAL PRO
// Friendly neighbourhood feel, service-area + location emphasis.
// SEO: local-service — "[City] + trade" clusters, geo signals, NAP schema.
// =============================================================================

const localProSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: {
      variant: "centered",
      showTextmark: true,
      locationBadgeVisible: true,
    },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 5, maxAnswerWords: 60, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Neighborhood Questions, Direct Answers",
      intro:
        "Local-service Q&A designed to answer practical homeowner concerns without generic marketing language.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "warm",
    },
    content: {
      eyebrow: "Neighborhood Priority",
      headline: "Community-Focused Emergency Service Grid",
      subheadline:
        "Friendly intake with clear urgency levels, realistic ETAs, and direct phone routing for local households.",
      bottomCtaText:
        "Emergency mode alerts dispatch to prioritize immediate neighborhood calls.",
      items: [
        {
          icon: "Local",
          title: "Neighborhood Routing",
          description:
            "Dispatch nearest available tech for community-first response.",
        },
        {
          icon: "Family",
          title: "Plain-Language Triage",
          description:
            "Simple prompts help households explain urgent issues quickly.",
        },
        {
          icon: "ETA",
          title: "Street-Level ETAs",
          description: "Estimate windows based on local zone coverage.",
        },
        {
          icon: "Care",
          title: "Aftercare Follow-Up",
          description:
            "Confirm stabilization and next-step recommendations after service.",
        },
      ],
    },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  {
    section: "about",
    enabled: true,
    order: 0,
    config: { showOwnerPhoto: true },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "inline" },
  },
  { section: "faq", enabled: true, order: 0, config: {} },
  { section: "how-it-works", enabled: false, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 5. PREMIUM SERVICE
// Editorial, serif-influenced, refined — positions business as high-end.
// SEO: trust-authority — expertise, portfolio schema, gallery alt-text.
// =============================================================================

const premiumSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "editorial", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 4, maxAnswerWords: 65, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Concierge-Level Clarity in Q&A",
      intro:
        "Well-structured, factual answers that help high-intent clients assess urgency and service fit quickly.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "premium",
    },
    content: {
      eyebrow: "Concierge Priority",
      headline: "Premium Emergency Intake with Structured Triage",
      subheadline:
        "High-touch intake that clarifies scope, response timing, and escalation path before technician arrival.",
      bottomCtaText:
        "Enable emergency mode for concierge-priority dispatch handling.",
      items: [
        {
          icon: "Concierge",
          title: "White-Glove Intake",
          description:
            "Refined triage flow captures urgency and property context.",
        },
        {
          icon: "Options",
          title: "Tiered Response Paths",
          description: "Present premium and standard response options clearly.",
        },
        {
          icon: "Control",
          title: "Coordinator Support",
          description:
            "Dedicated dispatch coordination for high-value urgent jobs.",
        },
        {
          icon: "Report",
          title: "Executive Summary",
          description:
            "Receive concise status updates from dispatch to completion.",
        },
      ],
    },
  },
  { section: "about", enabled: true, order: 0, config: { variant: "story" } },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 2, showIcons: true, variant: "cards-large" },
  },
  {
    section: "gallery",
    enabled: true,
    order: 0,
    config: { columns: 3, variant: "masonry" },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  {
    section: "reviews",
    enabled: true,
    order: 0,
    config: { showNFC: true, variant: "testimonials" },
  },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "consultation" },
  },
  { section: "faq", enabled: false, order: 0, config: {} },
  { section: "how-it-works", enabled: false, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
]);

// =============================================================================
// 6. 24/7 RESPONSE
// Urgency-first, phone number dominant, fast-response badge.
// SEO: emergency — "emergency [trade] [city]" keywords, 24/7 schema signals.
// =============================================================================

const emergencySections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "emergency", showTextmark: true, stickyPhone: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 4, maxAnswerWords: 50, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Critical Failure Q&A",
      intro:
        "Immediate, factual responses to urgent service scenarios so users can decide and act in seconds.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "signal",
    },
    content: {
      eyebrow: "Urgent Response",
      headline: "Urgency-First Response Grid for Critical Service Failures",
      subheadline:
        "Designed for outage and hazard scenarios with immediate triage and direct escalation to available technicians.",
      bottomCtaText:
        "Emergency mode activates priority queue and fastest available dispatch lane.",
      items: [
        {
          icon: "Priority",
          title: "Direct Urgent Intake",
          description:
            "Fast triage for outage, leak, and hazard events — call for current availability.",
        },
        {
          icon: "Critical",
          title: "Critical Failure Path",
          description: "Escalate high-risk issues without extra handoffs.",
        },
        {
          icon: "Dispatch",
          title: "Fast Technician Match",
          description:
            "Route to first qualified technician in active coverage zone.",
        },
        {
          icon: "Alert",
          title: "Priority Notifications",
          description:
            "Immediate status updates after emergency lane activation.",
        },
      ],
    },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "full-width", urgencyBadge: true },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 2, showIcons: true },
  },
  {
    section: "how-it-works",
    enabled: true,
    order: 0,
    config: { variant: "steps-numbered" },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "modal-trigger", urgencyLabel: true },
  },
  { section: "faq", enabled: true, order: 0, config: {} },
  { section: "about", enabled: true, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 7. VISUAL SHOWCASE
// Image/gallery-led, before-and-after focus, portfolio-heavy.
// SEO: visual-portfolio — gallery schema, project alt-text, image SEO.
// =============================================================================

const showcaseSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "full-bleed-gallery", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 5, maxAnswerWords: 60, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Project-Focused Q&A Highlights",
      intro:
        "Skimmable service answers mapped to common project concerns and scope questions.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "showcase",
    },
    content: {
      eyebrow: "Project-Ready Response",
      headline: "Visual-First Emergency Grid with Rapid Triage",
      subheadline:
        "Pair urgent intake with clear work categories so customers can identify scope and call the right lane quickly.",
      bottomCtaText:
        "Emergency mode is best for active leaks, failures, and service interruptions.",
      items: [
        {
          icon: "Visual",
          title: "Scope by Category",
          description:
            "Group emergency requests by clear project-style categories.",
        },
        {
          icon: "Capture",
          title: "Photo-Aware Intake",
          description: "Structured prompts align with visual issue reporting.",
        },
        {
          icon: "Route",
          title: "Correct Lane Dispatch",
          description: "Map issue type to the right specialist faster.",
        },
        {
          icon: "Proof",
          title: "Outcome Visibility",
          description:
            "Use transparent updates from intake through fix completion.",
        },
      ],
    },
  },
  {
    section: "gallery",
    enabled: true,
    order: 0,
    config: { columns: 3, variant: "masonry", showCaptions: true },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  { section: "about", enabled: true, order: 0, config: {} },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "inline" },
  },
  { section: "faq", enabled: false, order: 0, config: {} },
  { section: "how-it-works", enabled: false, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
]);

// =============================================================================
// 8. CONSULTATIVE
// Process-driven, how-it-works upfront, FAQ-rich, education-forward.
// SEO: consultative — FAQ schema, how-to rich results, authority content.
// =============================================================================

const consultativeSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "centered", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 6, maxAnswerWords: 70, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Process-Driven Questions Answered",
      intro:
        "Educational Q&A blocks that prioritize factual explanations over broad promotional copy.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "calm",
    },
    content: {
      eyebrow: "Guided Priority Routing",
      headline: "Process-Driven Emergency Intake for Better Outcomes",
      subheadline:
        "Set expectations upfront with structured triage, response windows, and service path transparency.",
      bottomCtaText:
        "Emergency mode is intended for urgent issues requiring near-term intervention.",
      items: [
        {
          icon: "Step 1",
          title: "Intake Questions",
          description:
            "Gather key failure symptoms before dispatch assignment.",
        },
        {
          icon: "Step 2",
          title: "Severity Classification",
          description:
            "Route by urgency level to reduce over-triage and delay.",
        },
        {
          icon: "Step 3",
          title: "Service Path Match",
          description: "Align request with the best technician skill profile.",
        },
        {
          icon: "Step 4",
          title: "Clear Next Action",
          description: "Show exact next steps after emergency mode is enabled.",
        },
      ],
    },
  },
  {
    section: "how-it-works",
    enabled: true,
    order: 0,
    config: { variant: "steps-numbered" },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 2, showIcons: true },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  { section: "faq", enabled: true, order: 0, config: { variant: "expanded" } },
  { section: "about", enabled: true, order: 0, config: {} },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "consultation" },
  },
  { section: "financing", enabled: true, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 9. COMMUNITY BUILT
// Warm, owner-story prominent, neighbourhood-first, family business feel.
// SEO: local-service + trust-authority — owner name, story, local E-E-A-T.
// =============================================================================

const communitySections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "centered", showTextmark: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 5, maxAnswerWords: 60, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Community Service Q&A",
      intro:
        "Clear local answers that help residents quickly understand scope, timelines, and response standards.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "warm",
    },
    content: {
      eyebrow: "Local Team Priority",
      headline: "Human-Centered Emergency Grid for Community Calls",
      subheadline:
        "Keep urgent support approachable with plain-language triage, clear fees, and immediate call options.",
      bottomCtaText:
        "Emergency mode flags your request for first-available technician routing.",
      items: [
        {
          icon: "Neighbor",
          title: "Friendly Intake Flow",
          description:
            "Plain prompts help residents report urgent issues quickly.",
        },
        {
          icon: "Local ETA",
          title: "Community Timing",
          description:
            "Estimate dispatch windows from neighborhood coverage patterns.",
        },
        {
          icon: "Transparent",
          title: "Clear Pricing",
          description:
            "Communicate pricing and scheduling terms before work begins.",
        },
        {
          icon: "Support",
          title: "Care-First Follow-Up",
          description:
            "Confirm resolution and provide practical after-service guidance.",
        },
      ],
    },
  },
  {
    section: "about",
    enabled: true,
    order: 0,
    config: { variant: "owner-story", showOwnerPhoto: true },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "badge-row" },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  {
    section: "reviews",
    enabled: true,
    order: 0,
    config: { showNFC: true, variant: "testimonials" },
  },
  { section: "how-it-works", enabled: false, order: 0, config: {} },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "inline" },
  },
  { section: "faq", enabled: true, order: 0, config: {} },
  { section: "financing", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// 10. CONVERSION PRO
// Booking/CTA-first, financing-prominent, single-goal layout.
// SEO: conversion — offer keywords, booking schema, financing keywords.
// =============================================================================

const conversionSections: SectionConfig[] = ordered([
  {
    section: "hero",
    enabled: true,
    order: 0,
    config: { variant: "split", showTextmark: true, ctaDense: true },
  },
  {
    section: "answer-first-aeo",
    enabled: true,
    order: 0,
    config: { maxItems: 4, maxAnswerWords: 55, includeJsonLd: true },
    content: {
      eyebrow: "Answer-First AEO",
      headline: "Decision-Stage Q&A",
      intro:
        "High-intent answers that remove uncertainty and support faster service booking decisions.",
    },
  },
  {
    section: "bento-emergency",
    enabled: true,
    order: 0,
    config: {
      visualDirection: "signal",
    },
    content: {
      eyebrow: "High-Intent Dispatch",
      headline: "Conversion-First Emergency Grid with One-Tap Escalation",
      subheadline:
        "Move urgent users from uncertainty to confirmed dispatch quickly with explicit timing and priority lane controls.",
      bottomCtaText:
        "Turn on emergency mode for fastest-response conversion flow.",
      items: [
        {
          icon: "Intent",
          title: "Urgency Capture",
          description:
            "Convert high-intent visitors with immediate triage prompts.",
        },
        {
          icon: "Frictionless",
          title: "One-Tap Escalation",
          description:
            "Reduce steps between issue recognition and dispatcher contact.",
        },
        {
          icon: "Proof",
          title: "Timing and Pricing Clarity",
          description:
            "Share scheduling expectations and upfront pricing before work begins.",
        },
        {
          icon: "Close",
          title: "Fast Dispatch Confirmation",
          description:
            "Confirm queue position to increase call completion rates.",
        },
      ],
    },
  },
  {
    section: "trust",
    enabled: true,
    order: 0,
    config: { variant: "full-width" },
  },
  {
    section: "booking",
    enabled: true,
    order: 0,
    config: { variant: "standalone", stickyMobile: true },
  },
  {
    section: "financing",
    enabled: true,
    order: 0,
    config: { variant: "prominent" },
  },
  {
    section: "services",
    enabled: true,
    order: 0,
    config: { columns: 3, showIcons: true },
  },
  { section: "reviews", enabled: true, order: 0, config: { showNFC: true } },
  { section: "how-it-works", enabled: true, order: 0, config: {} },
  { section: "faq", enabled: true, order: 0, config: {} },
  { section: "about", enabled: false, order: 0, config: {} },
  { section: "gallery", enabled: false, order: 0, config: { columns: 3 } },
]);

// =============================================================================
// Template Registry Map
// =============================================================================

export const TEMPLATE_REGISTRY: Record<string, SiteTemplate> = {
  // ── 1 ─────────────────────────────────────────────────────────────────────
  modern: {
    id: "modern",
    name: "Modern Minimal",
    slug: "modern",
    tagline: "Clean lines, professional edge",
    aesthetic: "clean",
    mood: "Professional · Timeless",
    description:
      "Clean, minimal design with bold typography and plenty of whitespace. Works for any trade that wants a professional, tech-forward look.",
    industry_fit: ["Electrical", "HVAC", "General Contractor", "Pest Control"],
    industry_also_good: [
      "Plumbing",
      "Roofing",
      "Cleaning Services",
      "Locksmith",
      "Garage Door",
      "Other",
    ],
    seo_strategy: "local-service",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Centred hero with H1 keyword headline",
      "3-column services grid",
      "Inline booking form",
      "Reviews with NFC card integration",
    ],
    preview_palette: {
      primary: "#2563EB",
      secondary: "#1E40AF",
      accent: "#DBEAFE",
      background: "#FFFFFF",
    },
    preview_image_url: null,
    default_layout_json: modernSections,
    base_css: null,
    is_active: true,
    is_default: true,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 2 ─────────────────────────────────────────────────────────────────────
  bold: {
    id: "bold",
    name: "Bold Impact",
    slug: "bold",
    tagline: "Unmissable presence in competitive markets",
    aesthetic: "bold",
    mood: "Aggressive · High-Energy",
    description:
      "High-contrast design with oversized typography and strong CTAs. Built for trades that compete hard on price and speed.",
    industry_fit: ["Plumbing", "HVAC", "Electrical", "Roofing"],
    industry_also_good: [
      "Concrete & Masonry",
      "General Contractor",
      "Tree Service",
      "Garage Door",
    ],
    seo_strategy: "local-service",
    schema_types: ["LocalBusiness", "Plumber", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Split-screen hero with phone CTA",
      "Full-width trust bar",
      "How It Works process strip",
      "Financing block prominent",
    ],
    preview_palette: {
      primary: "#DC2626",
      secondary: "#991B1B",
      accent: "#FEE2E2",
      background: "#0F172A",
    },
    preview_image_url: null,
    default_layout_json: boldSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 3 ─────────────────────────────────────────────────────────────────────
  "trust-first": {
    id: "trust-first",
    name: "Trust First",
    slug: "trust-first",
    tagline: "Let 5-star reviews do the selling",
    aesthetic: "trust",
    mood: "Credible · Reassuring",
    description:
      "Social proof-heavy layout that leads with your best reviews and credentials. Ideal for high-trust trades where reputation is everything.",
    industry_fit: [
      "Dental",
      "Medical",
      "Legal",
      "Real Estate",
      "Cleaning Services",
    ],
    industry_also_good: [
      "Landscaping",
      "Pool & Spa",
      "Pest Control",
      "Flooring",
    ],
    seo_strategy: "trust-authority",
    schema_types: ["LocalBusiness", "ProfessionalService"],
    feature_highlights: [
      "Reviews section immediately below hero",
      "Credential badge row (licences, certifications)",
      "FAQ section with schema markup",
      "Consultation-style booking CTA",
    ],
    preview_palette: {
      primary: "#059669",
      secondary: "#065F46",
      accent: "#D1FAE5",
      background: "#FFFFFF",
    },
    preview_image_url: null,
    default_layout_json: trustFirstSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 4 ─────────────────────────────────────────────────────────────────────
  "local-pro": {
    id: "local-pro",
    name: "Local Pro",
    slug: "local-pro",
    tagline: "Your neighbourhood expert, front and centre",
    aesthetic: "local",
    mood: "Friendly · Community-Rooted",
    description:
      "Warm, location-forward design that emphasises your community presence and service area. Perfect for businesses built on word-of-mouth.",
    industry_fit: [
      "Landscaping",
      "Pest Control",
      "Cleaning Services",
      "Pool & Spa",
    ],
    industry_also_good: [
      "Tree Service",
      "Painting",
      "Locksmith",
      "Garage Door",
      "Flooring",
    ],
    seo_strategy: "local-service",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Location badge in hero (city + service area)",
      "Owner photo in About section",
      "Neighbourhood-first copywriting hooks",
      "FAQ section for local queries",
    ],
    preview_palette: {
      primary: "#16A34A",
      secondary: "#14532D",
      accent: "#DCFCE7",
      background: "#FFFFFF",
    },
    preview_image_url: null,
    default_layout_json: localProSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 5 ─────────────────────────────────────────────────────────────────────
  premium: {
    id: "premium",
    name: "Premium Service",
    slug: "premium",
    tagline: "Position your work as the best in class",
    aesthetic: "premium",
    mood: "Refined · Editorial",
    description:
      "An editorial layout with generous spacing and gallery-forward sections. Designed to command premium pricing through visual excellence.",
    industry_fit: [
      "Flooring",
      "Pool & Spa",
      "General Contractor",
      "Landscaping",
    ],
    industry_also_good: [
      "Painting",
      "Roofing",
      "Concrete & Masonry",
      "Electrical",
    ],
    seo_strategy: "trust-authority",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Editorial hero with gallery integration",
      "Masonry gallery (before/after projects)",
      "Large-card services layout",
      "Testimonial-style reviews",
    ],
    preview_palette: {
      primary: "#7C3AED",
      secondary: "#4C1D95",
      accent: "#EDE9FE",
      background: "#FAFAF9",
    },
    preview_image_url: null,
    default_layout_json: premiumSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 6 ─────────────────────────────────────────────────────────────────────
  emergency: {
    id: "emergency",
    name: "24/7 Response",
    slug: "emergency",
    tagline: "They need you now — make it easy to call",
    aesthetic: "urgent",
    mood: "Urgent · Fast · Reliable",
    description:
      "Phone-first, urgency-driven layout designed to convert panicked searchers into booked jobs. The phone number is never more than a scroll away.",
    industry_fit: [
      "Plumbing",
      "HVAC",
      "Locksmith",
      "Garage Door",
      "Tree Service",
    ],
    industry_also_good: [
      "Electrical",
      "Roofing",
      "Pest Control",
      "General Contractor",
    ],
    seo_strategy: "emergency",
    schema_types: ["LocalBusiness", "Plumber", "EmergencyService"],
    feature_highlights: [
      "Sticky phone bar on all screen sizes",
      "Urgent response badge (shows 24/7 when hours are 24/7)",
      "Numbered How It Works (call → dispatch → fix)",
      "Emergency CTA booking button",
    ],
    preview_palette: {
      primary: "#EA580C",
      secondary: "#9A3412",
      accent: "#FFEDD5",
      background: "#0F172A",
    },
    preview_image_url: null,
    default_layout_json: emergencySections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 7 ─────────────────────────────────────────────────────────────────────
  showcase: {
    id: "showcase",
    name: "Visual Showcase",
    slug: "showcase",
    tagline: "Your work speaks louder than words",
    aesthetic: "visual",
    mood: "Portfolio-Led · Impressive",
    description:
      "Image-first layout with a full-bleed gallery hero and masonry portfolio grid. Let your completed projects sell the next job.",
    industry_fit: ["Painting", "Flooring", "Concrete & Masonry", "Landscaping"],
    industry_also_good: [
      "Pool & Spa",
      "Roofing",
      "General Contractor",
      "Tree Service",
    ],
    seo_strategy: "visual-portfolio",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Full-bleed gallery hero",
      "Masonry portfolio grid with project captions",
      "Image-rich services section",
      "SEO-optimised gallery alt-text prompts",
    ],
    preview_palette: {
      primary: "#0891B2",
      secondary: "#164E63",
      accent: "#CFFAFE",
      background: "#FFFFFF",
    },
    preview_image_url: null,
    default_layout_json: showcaseSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 8 ─────────────────────────────────────────────────────────────────────
  consultative: {
    id: "consultative",
    name: "Consultative",
    slug: "consultative",
    tagline: "Educate first, convert naturally",
    aesthetic: "process",
    mood: "Trustworthy · Methodical",
    description:
      "Process and education-forward design that walks visitors through your approach before asking for the sale. Great for complex or high-ticket jobs.",
    industry_fit: ["General Contractor", "Roofing", "Electrical", "HVAC"],
    industry_also_good: [
      "Landscaping",
      "Pool & Spa",
      "Flooring",
      "Concrete & Masonry",
    ],
    seo_strategy: "consultative",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "How It Works section immediately below hero",
      "Expanded FAQ with schema markup eligible",
      "Side-by-side services with detail cards",
      "Financing section + consultation booking",
    ],
    preview_palette: {
      primary: "#2563EB",
      secondary: "#1D4ED8",
      accent: "#DBEAFE",
      background: "#F8FAFC",
    },
    preview_image_url: null,
    default_layout_json: consultativeSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 9 ─────────────────────────────────────────────────────────────────────
  community: {
    id: "community",
    name: "Community Built",
    slug: "community",
    tagline: "Built by a neighbour, trusted by the block",
    aesthetic: "community",
    mood: "Warm · Personal · Honest",
    description:
      "Owner-story-forward layout that builds genuine connection with local customers. Ideal for small teams competing against big franchise brands.",
    industry_fit: [
      "Cleaning Services",
      "Pest Control",
      "Landscaping",
      "Painting",
    ],
    industry_also_good: [
      "Plumbing",
      "HVAC",
      "Electrical",
      "Tree Service",
      "Pool & Spa",
    ],
    seo_strategy: "local-service",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Owner photo + personal story in About",
      "Community-voice copywriting tone",
      "Testimonial-style review layout",
      "Local FAQ section (neighbourhood queries)",
    ],
    preview_palette: {
      primary: "#D97706",
      secondary: "#92400E",
      accent: "#FEF3C7",
      background: "#FFFBEB",
    },
    preview_image_url: null,
    default_layout_json: communitySections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },

  // ── 10 ────────────────────────────────────────────────────────────────────
  conversion: {
    id: "conversion",
    name: "Conversion Pro",
    slug: "conversion",
    tagline: "Every pixel is built to book the next job",
    aesthetic: "conversion",
    mood: "Direct · Action-Oriented",
    description:
      "Single-goal layout focused on getting visitors to book or call. Booking widget and financing offers appear early and persist throughout the page.",
    industry_fit: ["Plumbing", "HVAC", "Electrical", "Pest Control"],
    industry_also_good: [
      "Roofing",
      "Cleaning Services",
      "Locksmith",
      "Garage Door",
      "Tree Service",
    ],
    seo_strategy: "conversion",
    schema_types: ["LocalBusiness", "HomeAndConstructionBusiness"],
    feature_highlights: [
      "Booking widget in position 3 (above the fold on most screens)",
      "Financing offer block with prominent CTA",
      "Sticky mobile booking button",
      "Offer-keyword rich meta description prompts",
    ],
    preview_palette: {
      primary: "#7C3AED",
      secondary: "#6D28D9",
      accent: "#EDE9FE",
      background: "#0F172A",
    },
    preview_image_url: null,
    default_layout_json: conversionSections,
    base_css: null,
    is_active: true,
    is_default: false,
    created_at: NOW,
    updated_at: NOW,
  },
};

// ---------------------------------------------------------------------------
// Industry → Top-3 recommended template slugs
// Used by Step 4 template picker to surface the most relevant 3 cards first.
// Order matters: index 0 = strongest recommendation.
// ---------------------------------------------------------------------------

export const INDUSTRY_TEMPLATE_MAP: Record<string, [string, string, string]> = {
  Plumbing: ["emergency", "bold", "conversion"],
  HVAC: ["bold", "emergency", "conversion"],
  Electrical: ["bold", "modern", "consultative"],
  Roofing: ["bold", "consultative", "showcase"],
  Landscaping: ["showcase", "local-pro", "modern"],
  "Pest Control": ["local-pro", "community", "modern"],
  "Cleaning Services": ["community", "local-pro", "modern"],
  Painting: ["showcase", "modern", "local-pro"],
  Flooring: ["showcase", "premium", "modern"],
  "General Contractor": ["consultative", "premium", "showcase"],
  "Concrete & Masonry": ["showcase", "bold", "consultative"],
  "Tree Service": ["emergency", "local-pro", "bold"],
  "Garage Door": ["emergency", "bold", "modern"],
  Locksmith: ["emergency", "bold", "conversion"],
  "Pool & Spa": ["showcase", "premium", "local-pro"],
  Other: ["modern", "trust-first", "bold"],
};

// Default fallback when trade is not in the map
export const DEFAULT_INDUSTRY_TEMPLATES: [string, string, string] = [
  "modern",
  "bold",
  "trust-first",
];

// ---------------------------------------------------------------------------
// Convenience exports
// ---------------------------------------------------------------------------

export const DEFAULT_TEMPLATE = TEMPLATE_REGISTRY["modern"];

export const ALL_TEMPLATES = Object.values(TEMPLATE_REGISTRY);

export const ACTIVE_TEMPLATES = ALL_TEMPLATES.filter((t) => t.is_active);

// ---------------------------------------------------------------------------
// findTemplateBySlug — exact lookup in registry (no silent fallback)
// Returns null for unknown slugs or legacy placeholder strings like "default".
// ---------------------------------------------------------------------------

export function findTemplateBySlug(
  slug: string | null | undefined,
): SiteTemplate | null {
  if (typeof slug !== "string") return null;
  const trimmed = slug.trim();
  if (!trimmed) return null;
  return Object.prototype.hasOwnProperty.call(TEMPLATE_REGISTRY, trimmed)
    ? TEMPLATE_REGISTRY[trimmed]
    : null;
}

// ---------------------------------------------------------------------------
// getTemplate — get by slug, falls back to modern
// ---------------------------------------------------------------------------

export function getTemplate(slug: string): SiteTemplate {
  return findTemplateBySlug(slug) ?? DEFAULT_TEMPLATE;
}

// ---------------------------------------------------------------------------
// getRecommendedTemplateSlugs
// Returns the top-3 recommended slugs for a given industry/trade.
// Falls back to DEFAULT_INDUSTRY_TEMPLATES if trade not found.
// ---------------------------------------------------------------------------

export function getRecommendedTemplateSlugs(
  primaryTrade: string | null | undefined,
): [string, string, string] {
  if (!primaryTrade) return DEFAULT_INDUSTRY_TEMPLATES;
  return INDUSTRY_TEMPLATE_MAP[primaryTrade] ?? DEFAULT_INDUSTRY_TEMPLATES;
}

// ---------------------------------------------------------------------------
// getRecommendedTemplates
// Returns the top-3 SiteTemplate objects for a given industry/trade,
// plus whether each is a "primary" recommendation vs. "also good".
// ---------------------------------------------------------------------------

export function getRecommendedTemplates(
  primaryTrade: string | null | undefined,
): Array<{
  template: SiteTemplate;
  isTopPick: boolean;
  recommendRank: 1 | 2 | 3;
}> {
  const slugs = getRecommendedTemplateSlugs(primaryTrade);
  return slugs.map((slug, i) => ({
    template: getTemplate(slug),
    isTopPick: i === 0,
    recommendRank: (i + 1) as 1 | 2 | 3,
  }));
}

// ---------------------------------------------------------------------------
// Legacy Bento Emergency template defaults
// Used so previously persisted template placeholders never shadow a tenant's
// own onboarding operating hours or service area.
// ---------------------------------------------------------------------------

export const LEGACY_BENTO_OPERATING_HOURS_DEFAULTS: ReadonlySet<string> =
  new Set([
    "24/7 Priority Support",
    "24/7 Conversion Priority",
    "Extended Hours Dispatch",
    "Priority Support Window",
    "Local Priority Dispatch",
    "Concierge Dispatch Hours",
    "Photo-Verified Dispatch Hours",
    "Scheduled Priority Support",
    "Community Dispatch Hours",
  ]);

export const LEGACY_BENTO_SERVICE_AREA_DEFAULTS: ReadonlySet<string> = new Set([
  "Serving your local area",
]);

export interface TenantSectionContext {
  operatingHours?: string | null;
  serviceArea?: string | null;
  targetLocation?: string | null;
  /** Optional tenant-entered claim text (USP, tagline, value props, etc.). */
  tenantClaimText?: string | null;
  /** Explicit override or derived flag: tenant claims round-the-clock (24/7) service. */
  claims247?: boolean;
  /** Explicit override or derived flag: tenant claims same-day service/resolution. */
  claimsSameDay?: boolean;
}

const ROUND_THE_CLOCK_CLAIM_RE =
  /\b(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|open\s+24\b)/gi;

const UNGATED_247_COPY_RE =
  /\b(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|day\s+and\s+night|day\s+or\s+night|any\s*time)\b/gi;

const SAME_DAY_CLAIM_RE = /\bsame[- ]day\b/gi;

const NEGATION_PREFIX_WINDOW = 64;
const NEGATION_SUFFIX_WINDOW = 48;

const PRE_NEGATION_RE =
  /\b(?:do\s+not|does\s+not|did\s+not|don't|doesn't|didn't|is\s+not|are\s+not|am\s+not|was\s+not|were\s+not|isn't|aren't|wasn't|weren't|cannot|can\s+not|can't|will\s+not|won't|would\s+not|wouldn't|should\s+not|shouldn't|not(?!\s+(?:only|just)\b)|never|neither|nor|without|unable\s+to|unavailable|closed)\b/i;

const PRE_NO_NEGATION_RE =
  /\bno\s+(?:(?:after[- ]hours|overnight|emergency|urgent|weekend|holiday|guaranteed|round[- ]the[- ]clock|around[- ]the[- ]clock|24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|same[- ]day|service|dispatch|coverage|support|availability|appointments?|repairs?|calls?|or|and|,|\/|-)\s+)*$/i;

const POST_NEGATION_RE =
  /\b(?:(?:is|are|was|were)\s+not|isn't|aren't|wasn't|weren't|not\s+(?:available|offered|open|provided|guaranteed|included|supported|applicable|operating)|unavailable|never\s+(?:available|offered|open|provided|guaranteed|included)|(?:do|does)\s+not\s+(?:offer|provide|apply|operate|guarantee|include|run|cover|answer)|(?:don't|doesn't)\s+(?:offer|provide|apply|operate|guarantee|include|run|cover|answer)|(?:cannot|can\s+not|can't|won't|will\s+not)\s+(?:offer|provide|guarantee|respond|dispatch|be\s+guaranteed|be\s+available)|(?:is|are)\s+closed)\b/i;

function normalizeApostrophes(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'");
}

function findClauseStart(text: string, matchStart: number): number {
  const windowStart = Math.max(0, matchStart - NEGATION_PREFIX_WINDOW);
  let slice = text.slice(windowStart, matchStart);
  let offset = windowStart;

  // Hard punctuation / dash clause boundaries
  const hardRe = /[.!?;|\n\r—–:]|\s-\s/g;
  let lastBreak = 0;
  for (const m of slice.matchAll(hardRe)) {
    lastBreak = (m.index ?? 0) + m[0].length;
  }
  if (lastBreak > 0) {
    offset += lastBreak;
    slice = slice.slice(lastBreak);
  }

  // Contrast conjunctions or comma-introduced independent clauses break prior negation scope
  const softBreakRe =
    /\b(?:but|however|though|although|yet|whereas|instead)\b|,\s+(?:and|so|plus|we|our|you|they|it|book|call|get|contact|open|available|offering|providing)\b|\band\s+(?:we\s+)?(?:offer|provide|deliver|guarantee|respond|operate|are|have)\b/gi;
  let softBreak = 0;
  for (const m of slice.matchAll(softBreakRe)) {
    softBreak = (m.index ?? 0) + m[0].length;
  }
  if (softBreak > 0) {
    offset += softBreak;
  }

  return offset;
}

function findClauseEnd(text: string, matchEnd: number): number {
  const windowEnd = Math.min(text.length, matchEnd + NEGATION_SUFFIX_WINDOW);
  const slice = text.slice(matchEnd, windowEnd);

  const hardMatch = slice.match(/[.!?;|\n\r—–:,]|\s-\s/);
  let endOffset = hardMatch?.index ?? slice.length;

  const subSlice = slice.slice(0, endOffset);
  const softMatch = subSlice.match(
    /\b(?:but|however|though|although|yet|whereas|instead|so|that|which|who|where|when|because|since|if|unless|while)\b/i,
  );
  if (softMatch?.index !== undefined) {
    endOffset = Math.min(endOffset, softMatch.index);
  }

  return matchEnd + endOffset;
}

/**
 * Returns true iff the matched availability claim at `[matchStart, matchEnd)`
 * sits inside a negated clause (e.g. "We do not offer 24/7 service",
 * "24/7 service is not available", "No 24/7 dispatch", "We aren't open 24 hours").
 */
function isClaimMatchNegated(
  text: string,
  matchStart: number,
  matchEnd: number,
): boolean {
  // If a pattern captured a leading separator (e.g. " — Available 24/7"),
  // advance past it so preceding clauses before the dash are not misread.
  const matchedSlice = text.slice(matchStart, matchEnd);
  const leadSep = matchedSlice.match(/^\s*[—–-]\s*/);
  const effectiveStart = leadSep ? matchStart + leadSep[0].length : matchStart;

  const clauseStart = findClauseStart(text, effectiveStart);
  const clauseEnd = findClauseEnd(text, matchEnd);
  const prefix = normalizeApostrophes(text.slice(clauseStart, effectiveStart));
  const suffix = normalizeApostrophes(text.slice(matchEnd, clauseEnd));

  if (
    PRE_NEGATION_RE.test(prefix) ||
    PRE_NO_NEGATION_RE.test(prefix) ||
    /\bnon[-–]?$/i.test(prefix)
  ) {
    return true;
  }

  return POST_NEGATION_RE.test(suffix);
}

/**
 * Returns true iff `text` contains at least one non-negated match for `re`.
 */
function hasAffirmativeClaimMatch(text: string, re: RegExp): boolean {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const scanner = new RegExp(re.source, flags);
  for (const m of text.matchAll(scanner)) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (!isClaimMatchNegated(text, start, end)) {
      return true;
    }
  }
  return false;
}

function replaceAffirmativeMatches(
  text: string,
  re: RegExp,
  replacer: (match: string) => string,
): { text: string; changed: boolean } {
  let changed = false;
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const scanner = new RegExp(re.source, flags);
  const next = text.replace(scanner, (match, ...args) => {
    const offset = args[args.length - 2] as number;
    const fullStr = args[args.length - 1] as string;
    if (isClaimMatchNegated(fullStr, offset, offset + match.length)) {
      return match;
    }
    const replacement = replacer(match);
    if (replacement !== match) {
      changed = true;
    }
    return replacement;
  });
  return { text: changed ? next : text, changed };
}

/**
 * Returns true when an FAQ answer explicitly negates availability (e.g.
 * "No, we do not offer 24/7 service." or "We are not available 24/7.")
 * without making an affirmative 24/7 assertion.
 */
function isNegated247FaqAnswer(answer: string): boolean {
  if (!answer.trim()) return false;
  if (hasAffirmativeClaimMatch(answer, UNGATED_247_COPY_RE)) {
    return false;
  }
  const normalized = normalizeApostrophes(answer.trim());
  if (/^no\b/i.test(normalized)) {
    return true;
  }
  const scanner = new RegExp(UNGATED_247_COPY_RE.source, "gi");
  for (const m of answer.matchAll(scanner)) {
    const start = m.index ?? 0;
    if (isClaimMatchNegated(answer, start, start + m[0].length)) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true ONLY when the provided tenant-entered hours or claim text
 * explicitly indicates affirmative round-the-clock (24/7 / 24-hour) service.
 */
export function isRoundTheClockHoursOrClaim(
  text: string | null | undefined,
): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  return hasAffirmativeClaimMatch(text, ROUND_THE_CLOCK_CLAIM_RE);
}

/**
 * Returns true ONLY when the provided tenant-entered text explicitly makes an
 * affirmative same-day service or same-day resolution claim.
 */
export function isSameDayClaim(text: string | null | undefined): boolean {
  if (typeof text !== "string" || !text.trim()) return false;
  return hasAffirmativeClaimMatch(text, SAME_DAY_CLAIM_RE);
}

export interface TenantClaimAuthority {
  /** Authoritative operating hours after applying fallback precedence, or null. */
  effectiveOperatingHours: string | null;
  /** True iff 24/7 / round-the-clock claims are authorized. */
  allow247: boolean;
  /** True iff same-day claims are authorized. */
  allowSameDay: boolean;
}

/**
 * Extract the first non-legacy `bento-emergency.config.operatingHours` value
 * from a section array, ignoring legacy template placeholders.
 */
export function extractStoredBentoOperatingHours(
  sections?: SectionConfig[] | null,
): string | null {
  if (!Array.isArray(sections)) return null;
  for (const section of sections) {
    if (section.section !== "bento-emergency") continue;
    const rawHours = cleanAuthoritativeHours(section.config?.operatingHours);
    if (rawHours) return rawHours;
  }
  return null;
}

/**
 * Single shared derivation of 24/7 and same-day claim authority used by both
 * section application (`applyTenantContextToSections`) and variant generation
 * (`generate-site-content.ts`).
 *
 * Precedence:
 *   0. Conservative no-context default: when `context` is omitted (`undefined`
 *      or `null`), stored-value fallback authority does NOT apply and claims
 *      default to NOT authorized (neutral copy).
 *   1. Authoritative entered operating hours on `context` (top-level, then
 *      nested onboarding/brand/contact/intake sources, ignoring legacy
 *      placeholders) decide whenever present — entered business hours override
 *      stored section hours and secondary claim text.
 *   2. Only when `context` was supplied and no authoritative entered hours
 *      exist anywhere, a non-legacy stored section `operatingHours` fallback
 *      (`fallbackOperatingHours`) may serve as fallback authority.
 *   3. Only when `context` was supplied and no hours exist anywhere, explicit
 *      `claims247` / `claimsSameDay` flags or non-SEO `tenantClaimText` decide.
 *      SEO keywords and other non-operational fields never count.
 */
export function resolveTenantClaimAuthority(
  context?: TenantSectionContext | null,
  fallbackOperatingHours?: string | null,
): TenantClaimAuthority {
  if (context === undefined || context === null) {
    return {
      effectiveOperatingHours: null,
      allow247: false,
      allowSameDay: false,
    };
  }

  const enteredHours = cleanAuthoritativeHours(context.operatingHours);
  const storedHours = enteredHours
    ? null
    : cleanAuthoritativeHours(fallbackOperatingHours);
  const effectiveOperatingHours = enteredHours ?? storedHours;

  const allow247 = enteredHours
    ? isRoundTheClockHoursOrClaim(enteredHours) &&
      (typeof context.claims247 === "boolean" ? context.claims247 : true)
    : storedHours
      ? isRoundTheClockHoursOrClaim(storedHours)
      : typeof context.claims247 === "boolean"
        ? context.claims247
        : isRoundTheClockHoursOrClaim(context.tenantClaimText);

  const allowSameDay = enteredHours
    ? typeof context.claimsSameDay === "boolean"
      ? context.claimsSameDay
      : isSameDayClaim(enteredHours) ||
        isSameDayClaim(context.tenantClaimText)
    : storedHours
      ? isSameDayClaim(storedHours) ||
        (typeof context.claimsSameDay === "boolean"
          ? context.claimsSameDay
          : isSameDayClaim(context.tenantClaimText))
      : typeof context.claimsSameDay === "boolean"
        ? context.claimsSameDay
        : isSameDayClaim(context.tenantClaimText);

  return {
    effectiveOperatingHours,
    allow247,
    allowSameDay,
  };
}

/**
 * True iff the tenant's authoritative entered hours (or fallback stored
 * section hours when no entered hours exist, or explicit non-SEO claims when
 * no hours exist anywhere) assert 24/7 service.
 *
 * Precedence: authoritative `operatingHours` win over stored section hours and
 * secondary claim text so an ordinary business-hours tenant cannot have 24/7
 * unlocked by stale section values or stray copy.
 */
export function tenantClaims247(
  context?: TenantSectionContext | null,
  fallbackOperatingHours?: string | null,
): boolean {
  return resolveTenantClaimAuthority(context, fallbackOperatingHours).allow247;
}

/**
 * True iff the tenant's entered data (or fallback stored section hours when no
 * entered hours exist) explicitly asserts same-day service/resolution.
 */
export function tenantClaimsSameDay(
  context?: TenantSectionContext | null,
  fallbackOperatingHours?: string | null,
): boolean {
  return resolveTenantClaimAuthority(context, fallbackOperatingHours)
    .allowSameDay;
}

const CTA_OR_HEADING_AVAILABLE_247_RE =
  /(?:\s*[—–-]\s*)?\bavailable\s+(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?(?:\s+a\s+day)?|24\s*hrs?|day\s+and\s+night|day\s+or\s+night|any\s*time|round[- ]the[- ]clock|around[- ]the[- ]clock)\b/gi;

const CTA_OR_HEADING_BARE_247_RE =
  /\b(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|day\s+and\s+night|day\s+or\s+night|any\s*time)\b/gi;

const BODY_AVAILABLE_247_RE =
  /\bavailable\s+(?:24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?(?:\s+a\s+day)?|24\s*hrs?|day\s+and\s+night|day\s+or\s+night|any\s*time|round[- ]the[- ]clock|around[- ]the[- ]clock)\b/gi;

const BODY_BARE_247_RE =
  /\b(?:day\s+and\s+night|day\s+or\s+night|24\s*\/\s*7|24\s*x\s*7|24\s*[-–]?\s*hours?(?:\s+a\s+day)?|24\s*hrs?|twenty[- ]four\s+hours?|round[- ]the[- ]clock|around[- ]the[- ]clock|any\s*time)\b/gi;

export function neutralizeUngated247Text(
  text: string,
  kind: "heading" | "cta" | "body",
): string {
  if (!text || !hasAffirmativeClaimMatch(text, UNGATED_247_COPY_RE)) {
    return text;
  }

  if (kind === "cta") {
    const pass1 = replaceAffirmativeMatches(
      text,
      CTA_OR_HEADING_AVAILABLE_247_RE,
      () => "",
    );
    const pass2 = replaceAffirmativeMatches(
      pass1.text,
      CTA_OR_HEADING_BARE_247_RE,
      () => "",
    );
    if (!pass1.changed && !pass2.changed) return text;

    const cleaned = pass2.text
      .replace(/\s{2,}/g, " ")
      .replace(/^\s*[—–\-|:]\s*/, "")
      .replace(/\s*[—–\-|:]\s*$/, "")
      .trim();
    return cleaned || "Book Now";
  }

  if (kind === "heading") {
    const pass1 = replaceAffirmativeMatches(
      text,
      CTA_OR_HEADING_AVAILABLE_247_RE,
      () => "",
    );
    const pass2 = replaceAffirmativeMatches(
      pass1.text,
      CTA_OR_HEADING_BARE_247_RE,
      () => "",
    );
    if (!pass1.changed && !pass2.changed) return text;

    const cleaned = pass2.text
      .replace(/\s{2,}/g, " ")
      .replace(/^\s*[—–\-|:]\s*/, "")
      .replace(/\s*[—–\-|:]\s*$/, "")
      .trim();
    if (!cleaned) return "Local Service";
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  }

  // kind === "body"
  const pass1 = replaceAffirmativeMatches(
    text,
    /\breach us any\s*time\b/gi,
    (match) =>
      match[0] === "R"
        ? "Contact us for urgent help"
        : "contact us for urgent help",
  );
  const pass2 = replaceAffirmativeMatches(
    pass1.text,
    BODY_AVAILABLE_247_RE,
    (match) =>
      match[0] === "A"
        ? "Available during business hours"
        : "available during business hours",
  );
  const pass3 = replaceAffirmativeMatches(
    pass2.text,
    BODY_BARE_247_RE,
    () => "during business hours",
  );
  if (!pass1.changed && !pass2.changed && !pass3.changed) return text;

  return pass3.text
    .replace(
      /\bduring business hours(?:\s+during business hours)+\b/gi,
      "during business hours",
    )
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function neutralizeUngatedSameDayStepTitle(title: string): string {
  if (!title || !hasAffirmativeClaimMatch(title, SAME_DAY_CLAIM_RE)) {
    return title;
  }
  const trimmed = title.trim();
  const resolveMatch = trimmed.match(
    /^same[- ]day\s+resolv(?:e|ed|ing|ution)\b/i,
  );
  if (
    resolveMatch &&
    !isClaimMatchNegated(trimmed, 0, resolveMatch[0].length)
  ) {
    return "We Resolve It";
  }
  return replaceAffirmativeMatches(title, SAME_DAY_CLAIM_RE, (match) =>
    match[0] === "S" ? "Prompt" : "prompt",
  ).text;
}

export function neutralizeUngatedSameDayText(text: string): string {
  if (!text || !hasAffirmativeClaimMatch(text, SAME_DAY_CLAIM_RE)) {
    return text;
  }
  return replaceAffirmativeMatches(text, SAME_DAY_CLAIM_RE, (match) =>
    match[0] === "S" ? "Prompt" : "prompt",
  ).text;
}

function collectClaimStrings(values: unknown[]): string {
  const parts: string[] = [];
  for (const val of values) {
    if (typeof val === "string" && val.trim()) {
      parts.push(val.trim());
    } else if (Array.isArray(val)) {
      for (const item of val) {
        if (typeof item === "string" && item.trim()) {
          parts.push(item.trim());
        }
      }
    }
  }
  return parts.join(" | ");
}

function cleanOptionalText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function asPlainRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstOptionalText(...values: unknown[]): string | null {
  for (const value of values) {
    const cleaned = cleanOptionalText(value);
    if (cleaned) return cleaned;
  }
  return null;
}

/**
 * Returns non-empty entered operating hours, ignoring legacy template
 * placeholders (`LEGACY_BENTO_OPERATING_HOURS_DEFAULTS`) at every tier.
 */
function cleanAuthoritativeHours(value: unknown): string | null {
  const cleaned = cleanOptionalText(value);
  if (!cleaned || LEGACY_BENTO_OPERATING_HOURS_DEFAULTS.has(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Returns non-empty entered service area, ignoring legacy template
 * placeholders (`LEGACY_BENTO_SERVICE_AREA_DEFAULTS`).
 */
function cleanAuthoritativeServiceArea(value: unknown): string | null {
  const cleaned = cleanOptionalText(value);
  if (!cleaned || LEGACY_BENTO_SERVICE_AREA_DEFAULTS.has(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Resolve authoritative operating hours using explicit precedence tiers
 * (highest to lowest) so entered/top-level hours always win over nested
 * legacy copies:
 *   1. Top-level tenant/session fields (`operatingHours`, `operating_hours`,
 *      `businessHours`, `business_hours`, `hours`)
 *   2. Onboarding data (`onboarding_data.*`)
 *   3. Brand config top-level (`brand_config.*`)
 *   4. Nested contact copy (`brand_config.contact.*`)
 *   5. Nested intake profile copy (`brand_config.intake_profile.*`)
 *   6. Section-stored `bento-emergency.config.operatingHours` (evaluated only
 *      in `applyTenantContextToSections` when tiers 1–5 are all absent)
 */
function resolveAuthoritativeOperatingHours(
  src: Record<string, unknown>,
  onboarding: Record<string, unknown> | null,
  brand: Record<string, unknown> | null,
  contact: Record<string, unknown> | null,
  intake: Record<string, unknown> | null,
): string | null {
  const tiers: unknown[][] = [
    [
      src.operatingHours,
      src.operating_hours,
      src.businessHours,
      src.business_hours,
      src.hours,
    ],
    [
      onboarding?.operating_hours,
      onboarding?.business_hours,
      onboarding?.hours,
    ],
    [brand?.operating_hours, brand?.business_hours, brand?.hours],
    [contact?.operating_hours, contact?.business_hours, contact?.hours],
    [intake?.operating_hours, intake?.business_hours, intake?.hours],
  ];

  for (const tier of tiers) {
    for (const candidate of tier) {
      const cleaned = cleanAuthoritativeHours(candidate);
      if (cleaned) return cleaned;
    }
  }
  return null;
}

/**
 * Extract `{ operatingHours, serviceArea, targetLocation, claims247, claimsSameDay }`
 * from a tenant row or brand_config/session object without issuing any extra queries.
 * Only accepts non-empty string values for hours so structured JSON-LD
 * `OpeningHoursSpecification[]` arrays on `brand_config.operating_hours` are
 * skipped safely.
 */
export function extractTenantSectionContext(
  source: unknown,
): TenantSectionContext {
  const src = asPlainRecord(source);
  if (!src) {
    return {
      operatingHours: null,
      serviceArea: null,
      targetLocation: null,
      tenantClaimText: null,
      claims247: false,
      claimsSameDay: false,
    };
  }

  const brand =
    asPlainRecord(src.brand_config) ?? asPlainRecord(src.brandConfig);
  const contact = asPlainRecord(brand?.contact);
  const intake = asPlainRecord(brand?.intake_profile);
  const seo = asPlainRecord(brand?.seo);
  const content = asPlainRecord(brand?.content);
  const onboarding = asPlainRecord(src.onboarding_data);

  const operatingHours = resolveAuthoritativeOperatingHours(
    src,
    onboarding,
    brand,
    contact,
    intake,
  );

  const serviceArea =
    [
      src.serviceArea,
      src.service_area,
      onboarding?.service_area,
      onboarding?.serviceArea,
      brand?.service_area,
      brand?.serviceArea,
      seo?.service_area,
      seo?.serviceArea,
      contact?.service_area,
      contact?.serviceArea,
    ]
      .map(cleanAuthoritativeServiceArea)
      .find((value): value is string => value !== null) ?? null;

  const city = cleanOptionalText(src.city) ?? cleanOptionalText(contact?.city);
  const state =
    cleanOptionalText(src.state) ?? cleanOptionalText(contact?.state);
  const cityState = [city, state].filter(Boolean).join(", ") || null;

  const targetLocation =
    firstOptionalText(src.targetLocation, src.target_location) ?? cityState;

  // Claim evidence comes ONLY from explicit tenant-entered claim fields
  // (never from SEO keyword targeting fields like seo.target_keywords or
  // seo.key_phrases, which describe search intent rather than operational claims).
  const tenantClaimText =
    collectClaimStrings([
      src.usp,
      brand?.tagline,
      content?.usp,
      content?.value_propositions,
      content?.about_narrative,
      content?.primary_cta,
    ]) || null;

  // Authoritative entered hours decide the 24/7 gate whenever present: if an
  // authoritative hours source states ordinary business hours (not 24/7),
  // claims247 is false even if nested legacy hours or secondary text disagree.
  // Only fall back to tenantClaimText when no authoritative hours exist.
  const { allow247: claims247, allowSameDay: claimsSameDay } =
    resolveTenantClaimAuthority({
      operatingHours,
      tenantClaimText,
    });

  return {
    operatingHours,
    serviceArea,
    targetLocation,
    tenantClaimText,
    claims247,
    claimsSameDay,
  };
}

function gateSectionContent(
  section: SectionConfig,
  allow247: boolean,
  allowSameDay: boolean,
): Record<string, unknown> | undefined {
  if (!section.content || typeof section.content !== "object") {
    return section.content;
  }
  if (allow247 && allowSameDay) {
    return section.content as unknown as Record<string, unknown>;
  }

  const content = { ...(section.content as Record<string, unknown>) };

  const sanitizeField = (
    key: string,
    kind: "heading" | "cta" | "body",
  ): void => {
    const val = content[key];
    if (typeof val !== "string") return;
    let next = val;
    if (!allow247) {
      next = neutralizeUngated247Text(next, kind);
    }
    if (!allowSameDay) {
      next = neutralizeUngatedSameDayText(next);
    }
    content[key] = next;
  };

  sanitizeField("eyebrow", "heading");
  sanitizeField("headline", "heading");
  sanitizeField("locationBadge", "heading");
  sanitizeField("primaryCtaLabel", "cta");
  sanitizeField("secondaryCtaLabel", "cta");
  sanitizeField("bottomCtaText", "body");
  sanitizeField("subheadline", "body");
  sanitizeField("intro", "body");
  sanitizeField("body", "body");

  if (Array.isArray(content.highlights)) {
    content.highlights = content.highlights.map((entry) => {
      if (typeof entry !== "string") return entry;
      let next = entry;
      if (!allow247) next = neutralizeUngated247Text(next, "body");
      if (!allowSameDay) next = neutralizeUngatedSameDayText(next);
      return next;
    });
  }

  if (
    (section.section === "faq" || section.section === "answer-first-aeo") &&
    Array.isArray(content.items)
  ) {
    content.items = content.items.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const item = { ...(raw as Record<string, unknown>) };
      const q = typeof item.question === "string" ? item.question : "";
      const a = typeof item.answer === "string" ? item.answer : "";

      if (
        !allow247 &&
        hasAffirmativeClaimMatch(q, UNGATED_247_COPY_RE) &&
        !isNegated247FaqAnswer(a)
      ) {
        item.question = "Do you handle emergencies?";
        item.answer =
          "Call us and we'll help as quickly as we can during our business hours.";
      } else {
        if (!allow247 && typeof item.answer === "string") {
          item.answer = neutralizeUngated247Text(a, "body");
        }
        if (!allowSameDay && typeof item.question === "string") {
          item.question = neutralizeUngatedSameDayText(q);
        }
        if (!allowSameDay && typeof item.answer === "string") {
          item.answer = neutralizeUngatedSameDayText(String(item.answer));
        }
      }
      if (Array.isArray(item.keyFacts)) {
        item.keyFacts = item.keyFacts.map((fact) => {
          if (typeof fact !== "string") return fact;
          let nextFact = fact;
          if (!allow247) nextFact = neutralizeUngated247Text(nextFact, "body");
          if (!allowSameDay) nextFact = neutralizeUngatedSameDayText(nextFact);
          return nextFact;
        });
      }
      if (typeof item.sourceLabel === "string") {
        let nextSource = item.sourceLabel;
        if (!allow247) nextSource = neutralizeUngated247Text(nextSource, "body");
        if (!allowSameDay) nextSource = neutralizeUngatedSameDayText(nextSource);
        item.sourceLabel = nextSource;
      }
      return item;
    });
  } else if (section.section === "how-it-works" && Array.isArray(content.steps)) {
    content.steps = content.steps.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const step = { ...(raw as Record<string, unknown>) };
      if (typeof step.title === "string") {
        let nextTitle = step.title;
        if (!allow247) nextTitle = neutralizeUngated247Text(nextTitle, "heading");
        if (!allowSameDay) {
          nextTitle = neutralizeUngatedSameDayStepTitle(nextTitle);
        }
        step.title = nextTitle;
      }
      if (typeof step.description === "string") {
        let nextDesc = step.description;
        if (!allow247) nextDesc = neutralizeUngated247Text(nextDesc, "body");
        if (!allowSameDay) nextDesc = neutralizeUngatedSameDayText(nextDesc);
        step.description = nextDesc;
      }
      return step;
    });
  } else if (Array.isArray(content.items)) {
    content.items = content.items.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const item = { ...(raw as Record<string, unknown>) };
      if (typeof item.title === "string") {
        let nextTitle = item.title;
        if (!allow247) nextTitle = neutralizeUngated247Text(nextTitle, "heading");
        if (!allowSameDay) nextTitle = neutralizeUngatedSameDayText(nextTitle);
        item.title = nextTitle;
      }
      if (typeof item.description === "string") {
        let nextDesc = item.description;
        if (!allow247) nextDesc = neutralizeUngated247Text(nextDesc, "body");
        if (!allowSameDay) nextDesc = neutralizeUngatedSameDayText(nextDesc);
        item.description = nextDesc;
      }
      if (typeof item.caption === "string") {
        let nextCaption = item.caption;
        if (!allow247) {
          nextCaption = neutralizeUngated247Text(nextCaption, "body");
        }
        if (!allowSameDay) {
          nextCaption = neutralizeUngatedSameDayText(nextCaption);
        }
        item.caption = nextCaption;
      }
      if (typeof item.alt === "string") {
        let nextAlt = item.alt;
        if (!allow247) nextAlt = neutralizeUngated247Text(nextAlt, "body");
        if (!allowSameDay) nextAlt = neutralizeUngatedSameDayText(nextAlt);
        item.alt = nextAlt;
      }
      return item;
    });
  }

  if (section.section === "trust" && Array.isArray(content.badges)) {
    content.badges = content.badges.map((raw) => {
      if (!raw || typeof raw !== "object") return raw;
      const badge = { ...(raw as Record<string, unknown>) };
      if (typeof badge.label === "string") {
        let nextLabel = badge.label;
        if (!allow247) nextLabel = neutralizeUngated247Text(nextLabel, "heading");
        if (!allowSameDay) nextLabel = neutralizeUngatedSameDayText(nextLabel);
        badge.label = nextLabel;
      }
      if (typeof badge.sub === "string") {
        let nextSub = badge.sub;
        if (!allow247) nextSub = neutralizeUngated247Text(nextSub, "body");
        if (!allowSameDay) nextSub = neutralizeUngatedSameDayText(nextSub);
        badge.sub = nextSub;
      }
      return badge;
    });
  }

  return content;
}

/**
 * Apply tenant-entered onboarding details (operating hours, service area)
 * onto resolved sections so authoritative entered values always win over
 * template defaults, legacy placeholders, and stale stored section values
 * without fabricating numeric fields or brands, and gate 24/7 / same-day
 * template assertions on actual tenant data (JOB-012).
 */
export function applyTenantContextToSections(
  sections: SectionConfig[],
  tenantContext?: TenantSectionContext,
  fallbackOperatingHours?: string | null,
): SectionConfig[] {
  const hasTenantContext =
    tenantContext !== undefined && tenantContext !== null;
  const enteredHours = cleanAuthoritativeHours(tenantContext?.operatingHours);
  const enteredServiceArea = cleanAuthoritativeServiceArea(
    tenantContext?.serviceArea,
  );
  const targetLocation = cleanOptionalText(tenantContext?.targetLocation);

  // Stored-value fallback authority applies ONLY when tenantContext was
  // supplied; with no context (e.g. sitemap / generic resolution), claims
  // default conservatively to NOT authorized (neutral copy).
  const bentoStoredHours = hasTenantContext
    ? (extractStoredBentoOperatingHours(sections) ??
      cleanAuthoritativeHours(fallbackOperatingHours))
    : null;
  const { allow247, allowSameDay } = resolveTenantClaimAuthority(
    tenantContext,
    bentoStoredHours,
  );

  return sections.map((section) => {
    const currentConfig = { ...(section.config ?? {}) };
    let configChanged = false;

    if (section.section === "bento-emergency") {
      // Authoritative entered operating hours always win over any stored
      // section value (including non-legacy values snapshotted by an earlier
      // generation). When no entered hours exist, leave any stored value
      // untouched without fabricating one.
      if (enteredHours) {
        if (currentConfig.operatingHours !== enteredHours) {
          currentConfig.operatingHours = enteredHours;
          configChanged = true;
        }
      }

      // Same precedence for authoritative entered serviceArea: entered value
      // wins regardless of any stored section value. When no entered
      // serviceArea exists, targetLocation only fills missing/legacy values
      // so custom stored serviceArea values stay untouched.
      const existingArea = cleanOptionalText(currentConfig.serviceArea);
      if (enteredServiceArea) {
        if (currentConfig.serviceArea !== enteredServiceArea) {
          currentConfig.serviceArea = enteredServiceArea;
          configChanged = true;
        }
      } else if (
        targetLocation &&
        (!existingArea || LEGACY_BENTO_SERVICE_AREA_DEFAULTS.has(existingArea))
      ) {
        const derivedArea = /^serving\b/i.test(targetLocation)
          ? targetLocation
          : `Serving ${targetLocation}`;
        if (currentConfig.serviceArea !== derivedArea) {
          currentConfig.serviceArea = derivedArea;
          configChanged = true;
        }
      }
    }

    if (section.section === "services") {
      // Carry non-legacy stored bento fallback hours onto the services section
      // config ONLY when tenantContext was supplied and no authoritative
      // entered hours exist, so renderers like ServiceGrid (which receive
      // `tenant`, `config`, `content` from SectionRenderer) evaluate the exact
      // same shared derivation as generation without stale fallback leakage.
      if (hasTenantContext && !enteredHours && bentoStoredHours) {
        if (currentConfig.fallbackOperatingHours !== bentoStoredHours) {
          currentConfig.fallbackOperatingHours = bentoStoredHours;
          configChanged = true;
        }
      } else if (
        Object.prototype.hasOwnProperty.call(
          currentConfig,
          "fallbackOperatingHours",
        )
      ) {
        delete currentConfig.fallbackOperatingHours;
        configChanged = true;
      }
    }

    if (
      section.section === "trust" &&
      !allow247 &&
      currentConfig.urgencyBadge === true
    ) {
      currentConfig.urgencyBadge = false;
      configChanged = true;
    }

    if (
      section.section === "booking" &&
      !allow247 &&
      currentConfig.urgencyLabel === true
    ) {
      currentConfig.urgencyLabel = false;
      configChanged = true;
    }

    const gatedContent = gateSectionContent(section, allow247, allowSameDay);

    if (!configChanged && gatedContent === section.content) {
      return section;
    }

    return {
      ...section,
      config: configChanged ? currentConfig : section.config,
      content: gatedContent,
    };
  });
}

// ---------------------------------------------------------------------------
// resolveSections
// Merge tenant active sections with template defaults.
// Tenant config overrides template defaults; template fills in missing sections.
// ---------------------------------------------------------------------------

export function resolveSections(
  templateSections: SectionConfig[],
  tenantOverrides: SectionConfig[],
  tenantContext?: TenantSectionContext,
): SectionConfig[] {
  if (!tenantOverrides || tenantOverrides.length === 0) {
    const sorted = [...templateSections].sort((a, b) => a.order - b.order);
    return applyTenantContextToSections(sorted, tenantContext);
  }

  // Group tenant overrides by section type. A type can appear more than once
  // (duplicated sections), so this is a list per type, not a single entry.
  const overridesByType = new Map<string, SectionConfig[]>();
  for (const override of tenantOverrides) {
    const list = overridesByType.get(override.section) ?? [];
    list.push(override);
    overridesByType.set(override.section, list);
  }

  // Merge: tenant overrides win, template fills missing types. Every tenant
  // section of a type is kept (each merged over the template defaults).
  const merged = templateSections.flatMap((templateSection) => {
    const overrides = overridesByType.get(templateSection.section);
    if (!overrides) return [templateSection];
    return overrides.map((override) => ({
      ...templateSection,
      ...override,
      config: { ...templateSection.config, ...override.config },
    }));
  });

  // Include override-only sections not in the base template
  const templateSectionsSet = new Set(templateSections.map((s) => s.section));
  for (const override of tenantOverrides) {
    if (!templateSectionsSet.has(override.section)) {
      merged.push(override);
    }
  }

  const sorted = merged.sort((a, b) => a.order - b.order);
  return applyTenantContextToSections(sorted, tenantContext);
}
