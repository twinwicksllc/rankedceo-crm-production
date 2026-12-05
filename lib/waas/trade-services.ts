// Trade → fallback services shown when a services section has no items.
// Shared by ServiceGrid and the derived service pages (B2) so both agree.

export const TRADE_SERVICES: Record<string, { icon: string; label: string }[]> = {
  Plumbing: [
    { icon: "🚰", label: "Drain Cleaning" },
    { icon: "🔧", label: "Pipe Repair & Replacement" },
    { icon: "🚿", label: "Water Heater Services" },
    { icon: "🏠", label: "Fixture Installation" },
    { icon: "🚨", label: "24/7 Emergency Service" },
    { icon: "🔍", label: "Leak Detection" },
  ],
  HVAC: [
    { icon: "❄️", label: "AC Installation & Repair" },
    { icon: "🔥", label: "Heating Services" },
    { icon: "🌬️", label: "Air Quality & Filtration" },
    { icon: "🔧", label: "Maintenance Plans" },
    { icon: "🌡️", label: "Thermostat Upgrades" },
    { icon: "🚨", label: "24/7 Emergency Service" },
  ],
  Electrical: [
    { icon: "⚡", label: "Panel Upgrades" },
    { icon: "💡", label: "Lighting Installation" },
    { icon: "🔌", label: "Outlet & Switch Repair" },
    { icon: "🏠", label: "Whole-Home Rewiring" },
    { icon: "🔋", label: "EV Charger Installation" },
    { icon: "🚨", label: "24/7 Emergency Service" },
  ],
  Roofing: [
    { icon: "🏠", label: "Roof Replacement" },
    { icon: "🔧", label: "Leak Repair" },
    { icon: "🌧️", label: "Storm Damage Restoration" },
    { icon: "🔍", label: "Roof Inspections" },
    { icon: "🪟", label: "Gutters & Downspouts" },
    { icon: "📋", label: "Insurance Claims Support" },
  ],
  Landscaping: [
    { icon: "🌿", label: "Lawn Maintenance" },
    { icon: "🌳", label: "Tree Trimming & Removal" },
    { icon: "💧", label: "Irrigation Systems" },
    { icon: "🏡", label: "Landscape Design" },
    { icon: "🍂", label: "Seasonal Cleanup" },
    { icon: "🌱", label: "Sod & Seeding" },
  ],
  Painting: [
    { icon: "🏠", label: "Interior Painting" },
    { icon: "🎨", label: "Exterior Painting" },
    { icon: "🪵", label: "Cabinet Refinishing" },
    { icon: "✨", label: "Deck Staining" },
    { icon: "🔧", label: "Drywall Repair" },
    { icon: "🌟", label: "Color Consultation" },
  ],
  "General Contracting": [
    { icon: "🏗️", label: "Home Renovations" },
    { icon: "🏠", label: "Room Additions" },
    { icon: "🚪", label: "Door & Window Install" },
    { icon: "🪟", label: "Remodeling" },
    { icon: "🔧", label: "Repairs & Handyman" },
    { icon: "📋", label: "Project Management" },
  ],
  Flooring: [
    { icon: "🪵", label: "Hardwood Flooring" },
    { icon: "🏠", label: "Tile & Stone" },
    { icon: "🌿", label: "Luxury Vinyl Plank" },
    { icon: "✨", label: "Carpet Installation" },
    { icon: "🔧", label: "Floor Refinishing" },
    { icon: "📐", label: "Free Estimates" },
  ],
  default: [
    { icon: "⭐", label: "Quality Workmanship" },
    { icon: "⏱️", label: "On-Time Service" },
    { icon: "💰", label: "Upfront Pricing" },
    { icon: "🛡️", label: "Licensed & Insured" },
    { icon: "📞", label: "Free Estimates" },
    { icon: "🚨", label: "24/7 Availability" },
  ],
};

/** Fallback service labels for a trade; null when the trade has no specific list. */
export function tradeFallbackLabels(trade: string | null | undefined): string[] | null {
  if (!trade || trade === "default") return null;
  const list = TRADE_SERVICES[trade];
  return list ? list.map((item) => item.label) : null;
}
