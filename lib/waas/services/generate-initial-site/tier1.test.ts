import test from "node:test";
import assert from "node:assert/strict";
import { ALL_TEMPLATES } from "@/lib/waas/templates/registry";
import type { WaasTenant } from "@/lib/waas/types";
import { buildTier1Variant, TIER1_VARIANT_INDEX } from "./tier1";

// tenant_site_variants.variant_index has CHECK (variant_index BETWEEN 1 AND 3)
// (supabase/migrations/waas/015_waas_site_variants.sql). The Tier 1 build used
// to emit 0, which made every persist throw.
const DB_MIN = 1;
const DB_MAX = 3;

const tenant = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "test-tenant",
  legal_name: "Test Tenant",
  brand_config: { business_name: "Test Tenant" },
  target_location: "Lake Villa, IL",
  target_industry: "plumbing",
} as unknown as WaasTenant;

test("TIER1_VARIANT_INDEX satisfies the tenant_site_variants CHECK", () => {
  assert.ok(Number.isInteger(TIER1_VARIANT_INDEX));
  assert.ok(TIER1_VARIANT_INDEX >= DB_MIN && TIER1_VARIANT_INDEX <= DB_MAX);
});

test("buildTier1Variant emits a variant index the database accepts", () => {
  const template = ALL_TEMPLATES[0];
  assert.ok(template, "registry has at least one template");
  const variant = buildTier1Variant(tenant, template);
  assert.equal(variant.variantIndex, TIER1_VARIANT_INDEX);
  assert.ok(variant.variantIndex >= DB_MIN && variant.variantIndex <= DB_MAX);
  assert.ok(variant.sections.length > 0);
});
