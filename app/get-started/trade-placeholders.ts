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
  usp: "e.g. Dependable local service with clear communication, straightforward scope, and practical solutions for your customers.",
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
    usp: "e.g. Experienced local plumbers offering drain cleaning, water heater service, and clear communication on every job.",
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
    usp: "e.g. Experienced heating and cooling technicians offering clear diagnostics, seasonal maintenance, and straightforward pricing.",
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
    usp: "e.g. Experienced electricians delivering clean installations, thorough troubleshooting, and clear written scope.",
    targetKeywords:
      "local electrician near me, electrical panel upgrade, ev charger installation",
    serviceArea: "e.g. Your city and surrounding suburbs",
  },
  roofing: {
    businessName: "e.g. Summit Roofing & Exteriors LLC",
    servicesOffered:
      "List your top services (comma separated), e.g. Roof replacement, storm damage repair, gutter installation",
    targetAudience: "e.g. Homeowners and HOA communities in your region",
    domain: "summitroofing",
    usp: "e.g. Local roofing specialists offering thorough roof assessments, clear written scope, and durable exterior craftsmanship.",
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
    usp: "e.g. Reliable weekly crews and custom outdoor designs with clear seasonal plans and attentive local service.",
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
    usp: "e.g. Thoughtful residential and commercial pest treatments with clear prevention plans and responsive local scheduling.",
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
    usp: "e.g. Dependable cleaning teams using careful checklists, flexible scheduling, and consistent attention to detail.",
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
    usp: "e.g. Dust-controlled installations, in-home sample consultations, and careful finish work across hardwood, tile, and LVP.",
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
    usp: "e.g. Experienced remodeling teams managing schedules, communication, and craftsmanship under one roof with clear milestone pricing.",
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
    usp: "e.g. Properly reinforced pours and precision masonry built for local weather conditions and lasting durability.",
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
    usp: "e.g. Experienced tree care crews offering careful removals, thorough yard cleanup, and responsive storm cleanup.",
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
    usp: "e.g. Stocked service trucks for spring, opener, and door repairs with clear quotes before work begins.",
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
    usp: "e.g. Responsive mobile locksmiths offering careful entry, lock rekeying, and straightforward pricing.",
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
    usp: "e.g. Experienced pool technicians keeping your water balanced and equipment running smoothly with reliable weekly visits.",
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
