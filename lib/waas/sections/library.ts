// =============================================================================
// lib/waas/sections/library.ts
// The curated section library for the client Layout tab (B4+B3 plan, PR 4).
//
// Each entry has a short description for the "Add a section" picker and the
// starter content a new section arrives with. Starter content is neutral
// placeholder copy the client edits afterwards: it names no business facts,
// prices, credentials or reviews, so nothing untrue can go live by accident.
// `buildLayout` (layout.ts) copies it into every newly added section.
// =============================================================================

import type { SectionContent, SectionId } from "@/lib/waas/templates/types";

export interface LibraryEntry {
  section: SectionId;
  label: string;
  description: string;
}

export const SECTION_LIBRARY: ReadonlyArray<LibraryEntry> = [
  {
    section: "answer-first-aeo",
    label: "Quick Answers",
    description: "Short, direct answers to the questions customers ask first.",
  },
  {
    section: "bento-emergency",
    label: "Emergency Help",
    description: "Highlight the urgent jobs you respond to quickly.",
  },
  {
    section: "services",
    label: "Services",
    description: "Another list of what you offer.",
  },
  {
    section: "trust",
    label: "Trust Badges",
    description: "Licenses, guarantees and other reasons to choose you.",
  },
  {
    section: "financing",
    label: "Financing",
    description: "Financing options (shown only if financing is enabled).",
  },
  {
    section: "about",
    label: "About Us",
    description: "Tell your story and what sets you apart.",
  },
  {
    section: "faq",
    label: "FAQ",
    description: "Common questions and answers.",
  },
  {
    section: "how-it-works",
    label: "How It Works",
    description: "Walk customers through your process, step by step.",
  },
  {
    section: "gallery",
    label: "Photo Gallery",
    description: "Show off your work with photos.",
  },
];

const DEFAULTS: Partial<Record<SectionId, SectionContent>> = {
  "answer-first-aeo": {
    eyebrow: "Quick answers",
    headline: "Answers to common questions",
    intro: "Edit this section to answer what customers ask you most.",
    items: [
      {
        question: "Replace this with a question customers ask you",
        answer: "Replace this with a short, direct answer.",
      },
    ],
  },
  "bento-emergency": {
    eyebrow: "Urgent help",
    headline: "When you need help fast",
    subheadline: "Edit this section to list the urgent jobs you handle.",
    items: [
      {
        title: "Urgent service",
        description: "Describe how you respond when time matters.",
      },
    ],
  },
  services: {
    eyebrow: "What we do",
    headline: "More of our services",
    subheadline: "Edit this section to list more of what you offer.",
    items: [{ title: "New service", description: "Describe this service." }],
  },
  trust: {
    headline: "Why choose us",
    badges: [
      { label: "Edit this badge", sub: "Add a license, guarantee or award" },
    ],
  },
  financing: {},
  about: {
    eyebrow: "About us",
    headline: "About our business",
    body: "Tell customers who you are, how long you have been serving them and what you care about.",
  },
  faq: {
    eyebrow: "FAQ",
    headline: "Frequently asked questions",
    items: [
      {
        question: "Replace this with a question customers ask you",
        answer: "Replace this with your answer.",
      },
    ],
  },
  "how-it-works": {
    eyebrow: "Our process",
    headline: "How it works",
    intro: "Edit these steps to match how you work with customers.",
    steps: [
      {
        title: "Get in touch",
        description: "Tell customers how to reach you.",
      },
      { title: "We do the work", description: "Describe what happens next." },
    ],
  },
  gallery: {
    eyebrow: "Our work",
    headline: "Photos of our work",
    items: [],
  },
};

/**
 * A fresh copy of the starter content for a library type. Never shared between
 * sections, so editing one section cannot change another.
 */
export function defaultContentFor(section: SectionId): SectionContent {
  return JSON.parse(JSON.stringify(DEFAULTS[section] ?? {})) as SectionContent;
}
