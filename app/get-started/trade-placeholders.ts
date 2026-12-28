// =============================================================================
// Trade-aware (with trade-neutral fallback) onboarding placeholders
// Ensures a plumbing business never sees HVAC examples (and vice versa),
// while "Other" / non-listed trades see clean trade-neutral examples.
// =============================================================================

export interface TradePlaceholders {
  businessName: string;
  servicesOffered: string;
  targetAudience: string;
  domain: string;
  usp: string;
  targetKeywords: string;
  serviceArea: string;
}

const NEUTRAL_PLACEHOLDERS: TradePlaceholders = {
  businessName: "e.g. Your Business Name LLC",
  servicesOffered:
    "List your top services (comma separated), e.g. Consultations, installation, ongoing maintenance",
  targetAudience: "e.g. Local homeowners and businesses in your service area",
  domain: "yourbusiness",
  usp: "e.g. We provide fast, reliable service with upfront pricing, a 100% satisfaction guarantee, and over 10 years serving local customers.",
  targetKeywords:
    "e.g. [your primary service] [your city], [specialty service], local [your industry]",
  serviceArea: "e.g. Your city and surrounding neighborhoods",
};

const TRADE_PLACEHOLDERS: Record<string, TradePlaceholders> = {
  plumbing: {
    businessName: "e.g. Acme Plumbing LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Drain cleaning, water heater repair, sewer line replacement",
    targetAudience: "e.g. Homeowners and property managers in your metro area",
    domain: "acmeplumbing",
    usp: "e.g. Licensed master plumbers offering same-day emergency service, upfront flat-rate pricing, and a 100% workmanship guarantee.",
    targetKeywords:
      "emergency plumber near me, water heater repair, drain cleaning",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  hvac: {
    businessName: "e.g. Comfort Air Heating & Cooling LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. AC repair, furnace installation, seasonal HVAC tune-ups",
    targetAudience: "e.g. Homeowners and small commercial buildings nearby",
    domain: "comfortairhvac",
    usp: "e.g. NATE-certified technicians providing same-day heating and cooling repair with transparent pricing and a 100% satisfaction guarantee.",
    targetKeywords:
      "ac repair near me, furnace replacement, local hvac contractor",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  electrical: {
    businessName: "e.g. Brightline Electric LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Panel upgrades, EV charger installation, lighting & rewiring",
    targetAudience: "e.g. Local homeowners and commercial property owners",
    domain: "brightlineelectric",
    usp: "e.g. Licensed, insured electricians delivering code-compliant installations, same-day troubleshooting, and upfront estimates.",
    targetKeywords:
      "licensed electrician near me, electrical panel upgrade, ev charger installation",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  roofing: {
    businessName: "e.g. Summit Roofing & Exteriors LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Roof replacement, storm damage repair, gutter installation",
    targetAudience: "e.g. Homeowners and HOA communities in your region",
    domain: "summitroofing",
    usp: "e.g. Certified roofing specialists offering free drone inspections, clear written estimates, and industry-leading workmanship warranties.",
    targetKeywords:
      "roof replacement near me, emergency roof repair, local roofing contractor",
    serviceArea: "e.g. Your city and surrounding communities",
  },
  landscaping: {
    businessName: "e.g. Greenleaf Lawn & Landscape LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Lawn maintenance, patio hardscaping, seasonal cleanups",
    targetAudience: "e.g. Residential homeowners and commercial properties",
    domain: "greenleaflandscaping",
    usp: "e.g. Reliable weekly crews and custom outdoor designs backed by transparent seasonal plans and a satisfaction guarantee.",
    targetKeywords:
      "landscaping company near me, lawn care service, patio installation",
    serviceArea: "e.g. Your city and surrounding neighborhoods",
  },
  "pest control": {
    businessName: "e.g. Shield Pest Solutions LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. General pest control, termite inspection, rodent exclusion",
    targetAudience: "e.g. Local families, homeowners, and restaurants",
    domain: "shieldpestcontrol",
    usp: "e.g. Family- and pet-safe treatments with same-day response and a pest-free re-service guarantee.",
    targetKeywords:
      "pest control near me, termite treatment, rodent removal",
    serviceArea: "e.g. Your city and surrounding areas",
  },
  "cleaning services": {
    businessName: "e.g. Spotless Home & Office Cleaning LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Recurring home cleaning, deep cleaning, move-in/move-out service",
    targetAudience: "e.g. Busy families, homeowners, and local offices",
    domain: "spotlesscleaning",
    usp: "e.g. Background-checked teams using eco-friendly products with flexible scheduling and a 24-hour re-clean guarantee.",
    targetKeywords:
      "house cleaning service near me, deep cleaning, office cleaning",
    serviceArea: "e.g. Your city and surrounding neighborhoods",
  },
  painting: {
    businessName: "e.g. Precision Painting Co.",
    servicesOffered:
      "List your top services (comma separated), e.g. Interior painting, exterior painting, cabinet refinishing",
    targetAudience: "e.g. Homeowners and local commercial spaces",
    domain: "precisionpainting",
    usp: "e.g. Clean, detail-obsessed painters delivering crisp lines, premium low-VOC finishes, and on-time completion.",
    targetKeywords:
      "house painters near me, exterior painting, cabinet refinishing",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  flooring: {
    businessName: "e.g. Craftsman Flooring LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Hardwood installation, LVP flooring, tile & carpet replacement",
    targetAudience: "e.g. Homeowners, remodelers, and property managers",
    domain: "craftsmanflooring",
    usp: "e.g. Dust-controlled installations, in-home sample consultations, and lifetime installation warranties.",
    targetKeywords:
      "flooring installation near me, hardwood refinishing, lvp flooring",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  "general contractor": {
    businessName: "e.g. Cornerstone Remodeling & Construction LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Kitchen remodeling, bathroom renovations, home additions",
    targetAudience: "e.g. Homeowners planning renovations in your area",
    domain: "cornerstonebuilds",
    usp: "e.g. Licensed general contractors managing permits, schedules, and craftsmanship under one roof with clear milestone pricing.",
    targetKeywords:
      "general contractor near me, kitchen remodel, bathroom renovation",
    serviceArea: "e.g. Your city and surrounding communities",
  },
  "concrete & masonry": {
    businessName: "e.g. Solid Ground Concrete & Masonry LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Concrete driveways, stamped patios, brick & stone repair",
    targetAudience: "e.g. Homeowners and commercial property owners",
    domain: "solidgroundconcrete",
    usp: "e.g. Properly reinforced pours and precision masonry built to withstand freeze-thaw cycles and backed by a structural guarantee.",
    targetKeywords:
      "concrete contractor near me, driveway replacement, stamped concrete patio",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  "tree service": {
    businessName: "e.g. Canopy Tree Care LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Tree removal, pruning & trimming, stump grinding",
    targetAudience: "e.g. Residential homeowners and HOA properties",
    domain: "canopytreecare",
    usp: "e.g. Insured tree care specialists offering safe removals, thorough yard cleanup, and rapid storm response.",
    targetKeywords:
      "tree removal near me, tree trimming service, stump grinding",
    serviceArea: "e.g. Your city and surrounding areas",
  },
  "garage door": {
    businessName: "e.g. Reliable Garage Door Co.",
    servicesOffered:
      "List your top services (comma separated), e.g. Spring replacement, opener repair, new garage door installation",
    targetAudience: "e.g. Local homeowners needing fast repairs or upgrades",
    domain: "reliablegaragedoors",
    usp: "e.g. Fully stocked trucks for same-day spring and opener repairs with upfront quotes and multi-year parts warranties.",
    targetKeywords:
      "garage door repair near me, broken spring replacement, new garage doors",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  locksmith: {
    businessName: "e.g. Rapid Key Locksmith LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Home & auto lockouts, lock rekeying, smart lock installation",
    targetAudience: "e.g. Drivers, homeowners, and local businesses",
    domain: "rapidkeylocksmith",
    usp: "e.g. Fast mobile locksmiths with transparent upfront pricing, damage-free entry, and 24/7 emergency dispatch.",
    targetKeywords:
      "emergency locksmith near me, lock rekeying, car key replacement",
    serviceArea: "e.g. Your city and surrounding areas",
  },
  "pool & spa": {
    businessName: "e.g. ClearWater Pool & Spa LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Weekly pool maintenance, equipment repair, seasonal openings & closings",
    targetAudience: "e.g. Residential pool owners and community facilities",
    domain: "clearwaterpools",
    usp: "e.g. Certified pool technicians keeping your water balanced and equipment running smoothly all season with reliable weekly visits.",
    targetKeywords:
      "pool service near me, pool equipment repair, pool opening and closing",
    serviceArea: "e.g. Your city and surrounding neighborhoods",
  },
};

export function getTradePlaceholders(
  primaryTrade?: string | null,
): TradePlaceholders {
  const key = (primaryTrade ?? "").trim().toLowerCase();
  if (!key || key === "other") return NEUTRAL_PLACEHOLDERS;
  return TRADE_PLACEHOLDERS[key] ?? NEUTRAL_PLACEHOLDERS;
}

export function domainPlaceholderFromBusinessName(
  businessName?: string | null,
  primaryTrade?: string | null,
): string {
  const cleaned = (businessName ?? "")
    .toLowerCase()
    .replace(/\b(llc|inc|corp|co|ltd|company)\b/g, "")
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 28);
  if (cleaned.length >= 3) return cleaned;
  return getTradePlaceholders(primaryTrade).domain;
}
