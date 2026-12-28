import type { IndustryContentPack } from "../types";

const plumber: IndustryContentPack = {
  trade: "plumber",
  displayName: "Plumbing Services",

  defaultServices: [
    {
      title: "Emergency Leak Repair",
      description:
        "Prompt help for burst pipes, active leaks, and water-line issues — call for current availability.",
      icon: "🚨",
    },
    {
      title: "Drain Cleaning & Unclogging",
      description:
        "Camera-inspected drain clearing for kitchens, bathrooms, and main sewer lines.",
      icon: "🔧",
    },
    {
      title: "Water Heater Installation & Repair",
      description:
        "Water heater repair and replacement for tank and tankless systems.",
      icon: "🔥",
    },
    {
      title: "Pipe Repair & Replacement",
      description:
        "Trenchless and traditional pipe repair for copper, PVC, and cast-iron systems.",
      icon: "🔩",
    },
    {
      title: "Fixture Installation",
      description:
        "Faucets, toilets, sinks, showers, and garbage disposals — supply and install.",
      icon: "🚿",
    },
    {
      title: "Water Pressure & Quality Testing",
      description:
        "Diagnose low pressure, hard water, and water quality issues with on-site testing.",
      icon: "📊",
    },
    {
      title: "Sewer Line Services",
      description:
        "Sewer camera inspections, hydro-jetting, and full sewer line replacement.",
      icon: "🔍",
    },
    {
      title: "Remodelling & New Construction Plumbing",
      description:
        "Rough-in plumbing for kitchen and bathroom remodels and new builds.",
      icon: "🏗️",
    },
  ],

  defaultFaqs: [
    {
      question: "How quickly can you respond to an urgent plumbing issue?",
      answer:
        "Call us directly for current availability. We'll let you know our earliest available appointment window for your location.",
    },
    {
      question: "What should I expect during a plumbing service visit?",
      answer:
        "We inspect the issue, explain the cause and your repair options clearly, and review pricing with you before any work begins.",
    },
    {
      question: "How much does a drain cleaning service cost?",
      answer:
        "Pricing depends on the blockage, line length, and access point. We review the scope and cost with you before any work begins.",
    },
    {
      question: "Do you repair and replace both tank and tankless water heaters?",
      answer:
        "Yes — we service and replace standard tank and tankless water heaters. Call us for current availability and unit options for your home.",
    },
    {
      question: "What areas do you serve for plumbing repairs and installations?",
      answer:
        "We serve local residential and commercial customers across our service area. Call us with your address to confirm scheduling and current availability.",
    },
  ],

  heroCopyPatterns: {
    emergency: {
      eyebrow: "Urgent Plumbing Help",
      headline: "Prompt Plumbing Repairs When You Need Them",
      subheadline:
        "Burst pipes, blocked drains, or no hot water — call for current availability and direct dispatch.",
      ctaLabel: "Call Now for Availability",
    },
    standard: {
      eyebrow: "Local Plumbing Services",
      headline: "Reliable Plumbing You Can Count On",
      subheadline:
        "From small repairs to full installations, we deliver quality plumbing work with clear pricing.",
      ctaLabel: "Request Service",
    },
    conversion: {
      eyebrow: "Local Plumbing Services",
      headline: "Quality Plumbing, No Surprises",
      subheadline:
        "Clear scope, straightforward pricing, and dependable plumbing service for your home or business.",
      ctaLabel: "Request a Quote",
    },
    consultative: {
      eyebrow: "Expert Plumbing Advice & Service",
      headline: "Plumbing Done Properly, Explained Clearly",
      subheadline:
        "We walk you through every option so you can make confident, informed decisions about your plumbing.",
      ctaLabel: "Schedule a Consultation",
    },
    portfolio: {
      eyebrow: "Plumbing Portfolio",
      headline: "See the Quality We Deliver",
      subheadline:
        "Browse completed projects — from simple repairs to full bathroom and kitchen plumbing fitouts.",
      ctaLabel: "View Our Work",
    },
    informational: {
      eyebrow: "Your Local Plumbing Experts",
      headline: "Everything You Need to Know About Your Plumbing",
      subheadline:
        "Helpful guides, honest advice, and professional service from a team that puts knowledge first.",
      ctaLabel: "Learn More",
    },
  },

  seoKeywords: {
    headTerms: ["plumber", "plumbing services", "plumbing company"],
    midTail: [
      "emergency plumber",
      "residential plumber",
      "local plumbing services",
      "drain cleaning service",
      "water heater repair",
      "pipe repair service",
    ],
    longTail: [
      "burst pipe repair near me",
      "water heater replacement near me",
      "urgent plumbing repair near me",
      "blocked drain plumber cost",
      "best plumber in area",
    ],
    localModifiers: [
      "near me",
      "local",
      "in [city]",
      "[city] plumber",
      "best plumber [city]",
    ],
  },

  trustSignals: [
    "Local Plumbing Team",
    "Clear Scope & Pricing",
    "Residential & Commercial Service",
    "Call for Current Availability",
  ],

  defaultBrands: ["Kohler", "Moen", "Delta", "Bradford White"],

  heroImageQueries: [
    "plumber fixing pipe under sink",
    "professional plumber at work",
    "plumbing repair bathroom",
    "water pipe installation",
  ],
};

export default plumber;
