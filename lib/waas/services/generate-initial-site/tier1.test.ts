import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_TEMPLATES,
  findTemplateBySlug,
  getTemplate,
} from "@/lib/waas/templates/registry";
import type { SiteTemplateDbClient } from "@/lib/waas/templates/site-template-db";
import { computeDeployReadiness } from "@/lib/waas/actions/admin/compute-deploy-readiness";
import { generateSiteVariants } from "@/lib/waas/services/generate-site-content";
import type { WaasTenant } from "@/lib/waas/types";
import {
  buildTier1Variant,
  persistTier1Variant,
  resolveTemplate,
  TIER1_VARIANT_INDEX,
} from "./tier1";
import { runGeminiEnhancement } from "./tier2";
import { buildInitialSiteTier2Context } from "./index";
import { buildProfile } from "./profile";

// tenant_site_variants.variant_index has CHECK (variant_index BETWEEN 1 AND 3)
// (supabase/migrations/waas/015_waas_site_variants.sql). The Tier 1 build used
// to emit 0, which made every persist throw.
const DB_MIN = 1;
const DB_MAX = 3;

const tenant = {
  id: "00000000-0000-4000-8000-000000000001",
  slug: "walkthrough-demo-plumbing-llc-qqf6x",
  legal_name: "Walkthrough Demo Plumbing LLC",
  primary_trade: "Plumbing",
  target_location: "Lake Villa, IL",
  target_industry: "Plumbing",
  submitted_by_email: "owner@walkthroughdemo.example",
  usp: "24/7 licensed emergency plumbing with 45-minute arrival across Lake County",
  brand_config: {
    business_name: "Walkthrough Demo Plumbing LLC",
    selected_template_slug: "emergency",
    contact: {
      phone: "555-010-2470",
      email: "owner@walkthroughdemo.example",
    },
  },
} as unknown as WaasTenant;

interface FakeDbState {
  siteTemplates: Array<Record<string, unknown>>;
  tenantSiteConfig: Record<string, unknown> | null;
  variants: Array<Record<string, unknown>>;
}

function createFakeSupabase(initial?: Partial<FakeDbState>): {
  client: SiteTemplateDbClient;
  state: FakeDbState;
} {
  const state: FakeDbState = {
    siteTemplates: initial?.siteTemplates ?? [
      { id: "tpl-default-uuid", slug: "default", default_layout_json: [] },
    ],
    tenantSiteConfig: initial?.tenantSiteConfig ?? null,
    variants: initial?.variants ?? [],
  };

  let nextId = 1;

  const client: SiteTemplateDbClient = {
    from(table: string) {
      if (table === "site_templates") {
        return {
          select() {
            return {
              eq(_col: string, val: unknown) {
                return {
                  async maybeSingle() {
                    const found =
                      state.siteTemplates.find((row) => row.slug === val) ??
                      null;
                    return { data: found, error: null };
                  },
                };
              },
            };
          },
          upsert(payload: Record<string, unknown>) {
            return {
              select() {
                return {
                  async maybeSingle() {
                    let existing = state.siteTemplates.find(
                      (row) => row.slug === payload.slug,
                    );
                    if (!existing) {
                      existing = {
                        id: `tpl-seeded-${nextId++}`,
                        ...payload,
                      };
                      state.siteTemplates.push(existing);
                    } else {
                      Object.assign(existing, payload);
                    }
                    return { data: existing, error: null };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "tenant_site_config") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    if (!state.tenantSiteConfig) {
                      return { data: null, error: null };
                    }
                    const linked = state.siteTemplates.find(
                      (t) => t.id === state.tenantSiteConfig?.template_id,
                    );
                    return {
                      data: {
                        ...state.tenantSiteConfig,
                        site_templates: linked ?? null,
                      },
                      error: null,
                    };
                  },
                };
              },
            };
          },
          async upsert(payload: Record<string, unknown>) {
            state.tenantSiteConfig = {
              ...(state.tenantSiteConfig ?? {}),
              ...payload,
            };
            return { error: null };
          },
        };
      }

      if (table === "tenant_site_variants") {
        return {
          async upsert(payload: Record<string, unknown>) {
            const idx = state.variants.findIndex(
              (v) =>
                v.tenant_id === payload.tenant_id &&
                v.variant_index === payload.variant_index,
            );
            if (idx >= 0) {
              state.variants[idx] = { ...state.variants[idx], ...payload };
            } else {
              state.variants.push(payload);
            }
            return { error: null };
          },
        };
      }

      throw new Error(`Unexpected table in fake client: ${table}`);
    },
  };

  return { client, state };
}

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

test("findTemplateBySlug rejects legacy 'default' placeholder and resolves real templates", () => {
  assert.equal(findTemplateBySlug("default"), null);
  assert.equal(findTemplateBySlug("nonexistent"), null);
  assert.equal(findTemplateBySlug("emergency")?.slug, "emergency");
  assert.equal(findTemplateBySlug("emergency")?.name, "24/7 Response");
});

test("resolveTemplate honors the client's selected template ('emergency') from tenant_site_config", async () => {
  const { client } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: tenant.id,
      client_selected_template_slug: "emergency",
    },
  });

  const resolved = await resolveTemplate(tenant.id, tenant, client);
  assert.equal(resolved.slug, "emergency");
  assert.equal(resolved.name, "24/7 Response");
});

test("resolveTemplate ignores legacy 'default' slug and falls back to durable brand_config.selected_template_slug", async () => {
  const { client } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: tenant.id,
      client_selected_template_slug: "default",
    },
  });

  const resolved = await resolveTemplate(tenant.id, tenant, client);
  assert.equal(resolved.slug, "emergency");
});

test("fresh Tier 1 build produces enabled core sections for selected template and passes deploy readiness", async () => {
  const { client, state } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: tenant.id,
      client_selected_template_slug: "emergency",
      meta_title: "Walkthrough Demo Plumbing LLC — 24/7 Emergency Plumbing",
      meta_description:
        "24/7 licensed emergency plumbing with 45-minute arrival across Lake County. Call or book online now.",
    },
  });

  const resolvedTemplate = await resolveTemplate(tenant.id, tenant, client);
  assert.equal(resolvedTemplate.slug, "emergency");

  const variant = buildTier1Variant(tenant, resolvedTemplate);
  assert.equal(variant.templateSlug, "emergency");
  assert.match(variant.variantLabel, /24\/7 Response/);
  assert.match(variant.variantRationale, /Tier 1/i);

  const enabledInVariant = variant.sections
    .filter((s) => s.enabled)
    .map((s) => s.section);
  assert.ok(enabledInVariant.length > 0);
  assert.ok(enabledInVariant.includes("hero"));
  assert.ok(enabledInVariant.includes("services"));
  assert.ok(enabledInVariant.includes("booking"));

  // Persist through the unified Tier 1 persistence path
  await persistTier1Variant(tenant.id, variant, client);

  // Variant store updated with selected template
  assert.equal(state.variants.length, 1);
  assert.equal(state.variants[0].template_slug, "emergency");

  // Single source of truth: tenant_site_config has linked template_id + active_sections_json
  assert.ok(state.tenantSiteConfig?.template_id, "template_id should be linked");
  assert.equal(
    state.tenantSiteConfig?.client_selected_template_slug,
    "emergency",
  );
  assert.ok(
    Array.isArray(state.tenantSiteConfig?.active_sections_json) &&
      (state.tenantSiteConfig.active_sections_json as unknown[]).length > 0,
    "active_sections_json should be populated by Tier 1 build",
  );

  // Feed the exact persisted config row (with joined site_templates) into computeDeployReadiness
  const linkedTemplate = state.siteTemplates.find(
    (t) => t.id === state.tenantSiteConfig?.template_id,
  );
  const readiness = computeDeployReadiness(
    tenant as unknown as Record<string, unknown>,
    {
      ...state.tenantSiteConfig,
      site_templates: linkedTemplate ?? null,
    },
  );

  assert.equal(readiness.packageSummary.selectedTemplateSlug, "emergency");
  assert.ok(readiness.packageSummary.sectionCount > 0);
  assert.ok(readiness.packageSummary.enabledSections.includes("hero"));
  assert.ok(readiness.packageSummary.enabledSections.includes("services"));
  assert.ok(readiness.packageSummary.enabledSections.includes("booking"));

  const templateCheck = readiness.checks.find(
    (c) => c.id === "template_selected",
  );
  const coreSectionsCheck = readiness.checks.find(
    (c) => c.id === "core_sections",
  );
  assert.equal(templateCheck?.status, "pass");
  assert.equal(coreSectionsCheck?.status, "pass");
  assert.equal(readiness.ready, true);
});

test("generateSiteVariants derives deterministic variants from the tenant's selected template", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const variants = await generateSiteVariants(tenant);
    assert.equal(variants.length, 3);
    for (const v of variants) {
      assert.equal(v.templateSlug, "emergency");
      assert.match(v.variantLabel, /24\/7 Response/);
      const enabled = v.sections.filter((s) => s.enabled).map((s) => s.section);
      assert.ok(enabled.includes("hero"));
      assert.ok(enabled.includes("services"));
      assert.ok(enabled.includes("booking"));
    }

    // Without any selection, falls back to the 3 default templates
    const unselectedTenant = {
      ...tenant,
      brand_config: { business_name: "Unselected LLC" },
    } as unknown as WaasTenant;
    const fallbackVariants = await generateSiteVariants(unselectedTenant);
    assert.deepEqual(
      fallbackVariants.map((v) => v.templateSlug),
      ["bold", "trust-first", "modern"],
    );
    assert.equal(getTemplate("emergency").slug, "emergency");
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }
});

test("persistTier1Variant propagates tenant_site_config errors instead of swallowing them", async () => {
  const template = getTemplate("emergency");
  const variant = buildTier1Variant(tenant, template);

  const failingClient: SiteTemplateDbClient = {
    from(table: string) {
      if (table === "tenant_site_variants") {
        return {
          async upsert() {
            return { error: null };
          },
        };
      }
      if (table === "site_templates") {
        return {
          select() {
            return {
              eq() {
                return {
                  async maybeSingle() {
                    return {
                      data: { id: "tpl-emergency-uuid", slug: "emergency" },
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }
      if (table === "tenant_site_config") {
        return {
          async upsert() {
            return { error: { message: "permission denied for table tenant_site_config" } };
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  await assert.rejects(
    () => persistTier1Variant(tenant.id, variant, failingClient),
    /permission denied for table tenant_site_config/,
  );
});

function createTier2FakeSupabase(opts: {
  variantRow: Record<string, unknown>;
  configRow: Record<string, unknown>;
  failVariantUpdate?: string;
  failConfigUpdate?: string;
  mutateConfigBeforeSync?: (configRow: Record<string, unknown>) => void;
}) {
  const state = {
    variantRow: { ...opts.variantRow },
    configRow: { ...opts.configRow },
    configSelectCount: 0,
  };

  const makeFilterChain = (
    rowRef: () => Record<string, unknown>,
    onExec: (filters: Array<{ col: string; val: unknown; isNull?: boolean }>) => Promise<{ data: unknown; error: { message: string } | null }>,
  ) => {
    const filters: Array<{ col: string; val: unknown; isNull?: boolean }> = [];
    const chain = {
      eq(col: string, val: unknown) {
        filters.push({ col, val });
        return chain;
      },
      is(col: string, val: unknown) {
        filters.push({ col, val, isNull: true });
        return chain;
      },
      async maybeSingle() {
        const res = await onExec(filters);
        return res;
      },
      async select() {
        return onExec(filters);
      },
      then(resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) {
        return onExec(filters).then(resolve, reject);
      },
    };
    void rowRef;
    return chain;
  };

  const matchesFilters = (
    row: Record<string, unknown>,
    filters: Array<{ col: string; val: unknown; isNull?: boolean }>,
  ) =>
    filters.every((f) =>
      f.isNull ? row[f.col] === null || row[f.col] === undefined : row[f.col] === f.val,
    );

  const client: SiteTemplateDbClient = {
    from(table: string) {
      if (table === "tenant_site_variants") {
        return {
          select() {
            return makeFilterChain(
              () => state.variantRow,
              async (filters) => ({
                data: matchesFilters(state.variantRow, filters)
                  ? { ...state.variantRow }
                  : null,
                error: null,
              }),
            );
          },
          update(patch: Record<string, unknown>) {
            return makeFilterChain(
              () => state.variantRow,
              async (filters) => {
                if (opts.failVariantUpdate) {
                  return { data: null, error: { message: opts.failVariantUpdate } };
                }
                if (!matchesFilters(state.variantRow, filters)) {
                  return { data: [], error: null };
                }
                Object.assign(state.variantRow, patch);
                return { data: [{ id: state.variantRow.id }], error: null };
              },
            );
          },
        };
      }

      if (table === "tenant_site_config") {
        return {
          select() {
            return makeFilterChain(
              () => state.configRow,
              async (filters) => {
                state.configSelectCount += 1;
                if (state.configSelectCount === 2 && opts.mutateConfigBeforeSync) {
                  opts.mutateConfigBeforeSync(state.configRow);
                }
                return {
                  data: matchesFilters(state.configRow, filters)
                    ? { ...state.configRow }
                    : null,
                  error: null,
                };
              },
            );
          },
          update(patch: Record<string, unknown>) {
            return makeFilterChain(
              () => state.configRow,
              async (filters) => {
                // Allow initial in_progress / failure status writes (single tenant_id filter)
                const isStatusOnly =
                  "ai_enhancement_status" in patch &&
                  !("active_sections_json" in patch);
                if (!isStatusOnly && opts.failConfigUpdate) {
                  return { data: null, error: { message: opts.failConfigUpdate } };
                }
                if (!matchesFilters(state.configRow, filters)) {
                  return { data: [], error: null };
                }
                Object.assign(state.configRow, patch);
                return { data: [{ id: state.configRow.id }], error: null };
              },
            );
          },
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  return { client, state };
}

test("runGeminiEnhancement enters failure handler and keeps stores in sync when config write fails", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  const template = getTemplate("emergency");
  const tier1 = buildTier1Variant(tenant, template);
  const profile = buildProfile(tenant);

  const enhancedPayload = {
    variantLabel: "Enhanced Label",
    variantRationale: "Enhanced Rationale",
    sections: tier1.sections.map((s) =>
      s.section === "hero"
        ? { ...s, content: { ...(s.content ?? {}), headline: "AI Enhanced Headline" } }
        : s,
    ),
  };

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(enhancedPayload) }] } }],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  try {
    const { client, state } = createTier2FakeSupabase({
      variantRow: {
        id: "var-1",
        tenant_id: tenant.id,
        variant_index: tier1.variantIndex,
        status: "selected",
        template_slug: tier1.templateSlug,
        sections_json: tier1.sections,
        generation_notes: "tier1_deterministic",
        updated_at: "2026-12-27T00:00:00.000Z",
      },
      configRow: {
        id: "cfg-1",
        tenant_id: tenant.id,
        template_id: "tpl-emergency",
        client_selected_template_slug: "emergency",
        active_sections_json: tier1.sections,
        updated_at: "2026-12-27T00:00:00.000Z",
      },
      failConfigUpdate: "db write failed",
    });

    await runGeminiEnhancement(tenant.id, tier1, profile, template, client);

    assert.equal(state.configRow.ai_enhancement_status, "failed");
    assert.equal(state.variantRow.generation_notes, "tier1_deterministic");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("runGeminiEnhancement does not overwrite a newer template selected while Gemini was running", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-gemini-key";
  const template = getTemplate("emergency");
  const tier1 = buildTier1Variant(tenant, template);
  const profile = buildProfile(tenant);
  const newerSections = getTemplate("bold").default_layout_json;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        candidates: [
          {
            content: {
              parts: [{ text: JSON.stringify({ sections: tier1.sections }) }],
            },
          },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    )) as typeof fetch;

  try {
    const { client, state } = createTier2FakeSupabase({
      variantRow: {
        id: "var-1",
        tenant_id: tenant.id,
        variant_index: tier1.variantIndex,
        status: "selected",
        template_slug: tier1.templateSlug,
        sections_json: tier1.sections,
        generation_notes: "tier1_deterministic",
        updated_at: "2026-12-27T00:00:00.000Z",
      },
      configRow: {
        id: "cfg-1",
        tenant_id: tenant.id,
        template_id: "tpl-emergency",
        client_selected_template_slug: "emergency",
        active_sections_json: tier1.sections,
        updated_at: "2026-12-27T00:00:00.000Z",
      },
      mutateConfigBeforeSync(cfg) {
        cfg.template_id = "tpl-bold";
        cfg.client_selected_template_slug = "bold";
        cfg.active_sections_json = newerSections;
        cfg.updated_at = "2026-12-27T00:01:00.000Z";
      },
    });

    await runGeminiEnhancement(tenant.id, tier1, profile, template, client);

    assert.equal(state.configRow.template_id, "tpl-bold");
    assert.equal(state.configRow.client_selected_template_slug, "bold");
    assert.deepEqual(state.configRow.active_sections_json, newerSections);
    assert.equal(state.variantRow.generation_notes, "tier1_deterministic");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("buildProfile and buildTier1Variant render tenant-supplied services (string or array) instead of generic pack cards", async () => {
  const chosenServices = [
    "Emergency Plumbing",
    "Drain Cleaning",
    "Water Heater Repair",
    "Leak Detection",
    "Sewer Line Repair",
  ];

  // 1. Comma-separated string in brand_config.intake_profile.services_offered (Step 1 writer)
  const stringServicesTenant = {
    ...tenant,
    target_location: "Chicago, IL",
    brand_config: {
      ...tenant.brand_config,
      intake_profile: {
        services_offered: chosenServices.join(", "),
        target_audience: "Homeowners",
      },
    },
  } as unknown as WaasTenant;

  const profileFromString = buildProfile(stringServicesTenant);
  assert.deepEqual(profileFromString.services, chosenServices);
  assert.equal(profileFromString.targetAudience, "Homeowners");

  const variantFromString = buildTier1Variant(
    stringServicesTenant,
    getTemplate("emergency"),
  );
  const servicesSection = variantFromString.sections.find(
    (s) => s.section === "services",
  );
  const items = (
    servicesSection?.content as { items?: Array<{ title: string }> } | undefined
  )?.items;
  assert.deepEqual(
    items?.map((i) => i.title),
    chosenServices,
  );

  // 2. Array in brand_config.services / brand_config.intake_profile.services_offered
  const arrayServicesTenant = {
    ...tenant,
    brand_config: {
      ...tenant.brand_config,
      intake_profile: {
        services_offered: chosenServices,
        target_audience: "",
      },
    },
  } as unknown as WaasTenant;

  const profileFromArray = buildProfile(arrayServicesTenant);
  assert.deepEqual(profileFromArray.services, chosenServices);
  // Empty string target_audience falls back cleanly instead of producing "Built for  in ..."
  assert.equal(
    profileFromArray.targetAudience,
    "Homeowners and local businesses",
  );

  // 3. Top-level brand_config.services_offered (array of objects)
  const topLevelServicesTenant = {
    ...tenant,
    brand_config: {
      ...tenant.brand_config,
      services_offered: chosenServices.map((title) => ({ title })),
    },
  } as unknown as WaasTenant;
  assert.deepEqual(buildProfile(topLevelServicesTenant).services, chosenServices);

  // 4. generateSiteVariants deterministic path also carries tenant services
  const prevKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  try {
    const variants = await generateSiteVariants(arrayServicesTenant);
    const v1Services = variants[0].sections.find((s) => s.section === "services");
    const v1Items = (
      v1Services?.content as { items?: Array<{ title: string }> } | undefined
    )?.items;
    assert.deepEqual(
      v1Items?.map((i) => i.title),
      chosenServices,
    );
  } finally {
    if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
  }

  // 5. Fallback to content pack defaults ONLY when tenant provided no services
  const noServicesProfile = buildProfile(tenant);
  assert.ok(noServicesProfile.services.length > 0);
});

test("buildInitialSiteTier2Context + runGeminiEnhancement gates nested business hours and preserves entered bento values", async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevFetch = globalThis.fetch;
  process.env.GEMINI_API_KEY = "test-gemini-key";

  const nestedHoursTenant = {
    ...tenant,
    id: "00000000-0000-4000-8000-000000000099",
    primary_trade: "HVAC",
    target_industry: "HVAC",
    target_location: "Austin, TX",
    usp: "24/7 fast service across Austin",
    onboarding_data: {
      operating_hours: "Mon-Fri 9AM-6PM",
      service_area: "Austin, TX",
    },
    brand_config: {
      business_name: "Austin Comfort HVAC LLC",
      selected_template_slug: "modern",
      contact: {
        phone: "512-555-0142",
        email: "owner@austincomfort.example",
        operating_hours: "24/7",
      },
      bento_emergency: {
        brands: ["Carrier", "Trane"],
        responseMinutes: 35,
        dispatchFee: 65,
      },
    },
  } as unknown as WaasTenant;

  const modernTemplate = getTemplate("modern");
  const tier1 = buildTier1Variant(nestedHoursTenant, modernTemplate);
  const profile = buildProfile(nestedHoursTenant);
  const { tenantContext, existingBento } = buildInitialSiteTier2Context(
    nestedHoursTenant,
    tier1.sections,
  );

  assert.equal(tenantContext.operatingHours, "Mon-Fri 9AM-6PM");
  assert.equal(tenantContext.serviceArea, "Austin, TX");
  assert.equal(tenantContext.claims247, false);
  assert.deepEqual(existingBento?.brands, ["Carrier", "Trane"]);
  assert.equal(existingBento?.responseMinutes, 35);
  assert.equal(existingBento?.dispatchFee, 65);

  let capturedPrompt = "";
  const enhancedPayload = {
    variantLabel: "24/7 Same-Day HVAC",
    variantRationale: "Round-the-clock same-day repairs.",
    sections: tier1.sections.map((s) => {
      if (s.section === "hero") {
        return {
          ...s,
          content: {
            ...(s.content ?? {}),
            headline: "24/7 Same-Day HVAC in Austin",
          },
        };
      }
      if (s.section === "bento-emergency") {
        return {
          ...s,
          config: {
            ...(s.config ?? {}),
            brands: ["FakeAIBrand"],
            responseMinutes: 15,
            dispatchFee: 199,
            operatingHours: "24/7",
            serviceArea: "Nationwide",
          },
        };
      }
      return s;
    }),
  };

  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as {
      contents?: Array<{ parts?: Array<{ text?: string }> }>;
    };
    capturedPrompt = body.contents?.[0]?.parts?.[0]?.text ?? "";
    return new Response(
      JSON.stringify({
        candidates: [
          { content: { parts: [{ text: JSON.stringify(enhancedPayload) }] } },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  try {
    const { client, state } = createTier2FakeSupabase({
      variantRow: {
        id: "var-r7-1",
        tenant_id: nestedHoursTenant.id,
        variant_index: tier1.variantIndex,
        status: "selected",
        template_slug: tier1.templateSlug,
        sections_json: tier1.sections,
        generation_notes: "tier1_deterministic",
        updated_at: "2026-12-28T00:00:00.000Z",
      },
      configRow: {
        id: "cfg-r7-1",
        tenant_id: nestedHoursTenant.id,
        template_id: "tpl-modern",
        client_selected_template_slug: "modern",
        active_sections_json: tier1.sections,
        updated_at: "2026-12-28T00:00:00.000Z",
      },
    });

    await runGeminiEnhancement(
      nestedHoursTenant.id,
      tier1,
      profile,
      modernTemplate,
      client,
      tenantContext,
      existingBento,
    );

    assert.equal(state.configRow.ai_enhancement_status, "completed");
    assert.match(capturedPrompt, /Operating hours: Mon-Fri 9AM-6PM/);
    assert.match(capturedPrompt, /Do NOT claim 24\/7/i);
    const activeSections = state.configRow.active_sections_json as Array<{
      section: string;
      config?: Record<string, unknown>;
      content?: { headline?: string };
    }>;
    const hero = activeSections.find((s) => s.section === "hero");
    assert.ok(
      !/24\s*\/\s*7|same[- ]day/i.test(hero?.content?.headline ?? ""),
      `Expected gated headline, got: ${hero?.content?.headline ?? ""}`,
    );
    const bento = activeSections.find((s) => s.section === "bento-emergency");
    assert.deepEqual(bento?.config?.brands, ["Carrier", "Trane"]);
    assert.equal(bento?.config?.responseMinutes, 35);
    assert.equal(bento?.config?.dispatchFee, 65);
    assert.equal(bento?.config?.operatingHours, "Mon-Fri 9AM-6PM");
    assert.equal(bento?.config?.serviceArea, "Austin, TX");
    assert.ok(
      !/24\s*\/\s*7|same[- ]day/i.test(String(state.variantRow.variant_label)),
    );
    assert.ok(
      !/round[- ]the[- ]clock|same[- ]day/i.test(
        String(state.variantRow.variant_rationale),
      ),
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test("buildTier1Variant + persistTier1Variant gates emergency template for a business-hours tenant before persistence", async () => {
  const businessHoursTenant = {
    ...tenant,
    id: "00000000-0000-4000-8000-000000000108",
    usp: "Dependable weekday plumbing across Lake County",
    onboarding_data: {
      operating_hours: "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
      service_area: "Gurnee and surrounding Lake County",
    },
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
      contact: {
        phone: "555-010-2470",
        email: "owner@finalcheck.example",
        operating_hours: "24/7",
      },
    },
  } as unknown as WaasTenant;

  const emergencyTemplate = getTemplate("emergency");
  const tier1 = buildTier1Variant(businessHoursTenant, emergencyTemplate);
  const { client, state } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: businessHoursTenant.id,
      client_selected_template_slug: "emergency",
    },
  });

  await persistTier1Variant(businessHoursTenant.id, tier1, client);

  const persistedSections = state.tenantSiteConfig?.active_sections_json as Array<{
    section: string;
    config?: Record<string, unknown>;
    content?: Record<string, unknown>;
  }>;
  assert.ok(Array.isArray(persistedSections) && persistedSections.length > 0);
  assert.deepEqual(state.variants[0]?.sections_json, persistedSections);

  const forbidden =
    /\b(?:24\s*\/\s*7|24\s*hours?|day\s+and\s+night|any\s*time|same[- ]day)\b/i;
  for (const section of persistedSections) {
    const text = JSON.stringify(section.content ?? {});
    assert.ok(
      !forbidden.test(text),
      `Tier 1 persisted section "${section.section}" must not carry ungated claim: ${text}`,
    );
  }

  assert.equal(
    persistedSections.find((s) => s.section === "trust")?.config?.urgencyBadge,
    false,
  );
  assert.equal(
    persistedSections.find((s) => s.section === "booking")?.config
      ?.urgencyLabel,
    false,
  );
  assert.equal(
    persistedSections.find((s) => s.section === "bento-emergency")?.config
      ?.operatingHours,
    "Mon-Fri 8AM-5PM, Sat 9AM-1PM",
  );
});

test("buildTier1Variant + persistTier1Variant gates variantLabel and variantRationale on emergency template for business-hours tenant while keeping them for 24/7 tenant", async () => {
  const emergencyTemplate = getTemplate("emergency");
  assert.equal(emergencyTemplate.name, "24/7 Response");

  const businessHoursTenant = {
    ...tenant,
    id: "00000000-0000-4000-8000-000000000109",
    usp: "Dependable weekday plumbing across Lake County",
    onboarding_data: {
      operating_hours: "Mon-Fri 8AM-5PM",
      service_area: "Lake County, IL",
    },
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
      contact: {
        phone: "555-010-2470",
        email: "owner@finalcheck.example",
      },
    },
  } as unknown as WaasTenant;

  const bizVariant = buildTier1Variant(businessHoursTenant, emergencyTemplate);
  const { client: bizClient, state: bizState } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: businessHoursTenant.id,
      client_selected_template_slug: "emergency",
    },
  });
  await persistTier1Variant(businessHoursTenant.id, bizVariant, bizClient);

  const persistedBizLabel = String(bizState.variants[0]?.variant_label ?? "");
  const persistedBizRationale = String(
    bizState.variants[0]?.variant_rationale ?? "",
  );
  assert.equal(persistedBizLabel, bizVariant.variantLabel);
  assert.equal(persistedBizRationale, bizVariant.variantRationale);
  assert.ok(persistedBizLabel.length > 0);
  assert.ok(persistedBizRationale.length > 0);
  assert.ok(
    !/\b(?:24\s*\/\s*7|24\s*hours?|round[- ]the[- ]clock|same[- ]day)\b/i.test(
      persistedBizLabel,
    ),
    `Business-hours Tier 1 variant_label must not assert 24/7: ${persistedBizLabel}`,
  );
  assert.ok(
    !/\b(?:24\s*\/\s*7|24\s*hours?|round[- ]the[- ]clock|same[- ]day)\b/i.test(
      persistedBizRationale,
    ),
    `Business-hours Tier 1 variant_rationale must not assert 24/7: ${persistedBizRationale}`,
  );

  // Catalog display name stays untouched
  assert.equal(getTemplate("emergency").name, "24/7 Response");

  // Control: genuine 24/7 tenant keeps original label and rationale
  const tenant247 = {
    ...businessHoursTenant,
    id: "00000000-0000-4000-8000-000000000110",
    onboarding_data: {
      operating_hours: "24/7",
      service_area: "Lake County, IL",
    },
  } as unknown as WaasTenant;

  const variant247 = buildTier1Variant(tenant247, emergencyTemplate);
  const { client: client247, state: state247 } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: tenant247.id,
      client_selected_template_slug: "emergency",
    },
  });
  await persistTier1Variant(tenant247.id, variant247, client247);

  assert.equal(state247.variants[0]?.variant_label, "24/7 Response — Plumbing");
  assert.match(
    String(state247.variants[0]?.variant_rationale ?? ""),
    /using the "24\/7 Response" template/,
  );
});

test("buildTier1Variant + persistTier1Variant preserves entered Bento brands/responseMinutes/dispatchFee and leaves unentered fields empty", async () => {
  const emergencyTemplate = getTemplate("emergency");

  // 1. Full entered Bento values preserved across both persisted stores
  const fullBentoTenant = {
    ...tenant,
    id: "00000000-0000-4000-8000-000000000111",
    usp: "Dependable weekday plumbing across Lake County",
    onboarding_data: {
      operating_hours: "Mon-Fri 8AM-5PM",
      service_area: "Lake County, IL",
    },
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
      bento_emergency: {
        brands: ["Kohler", "Rheem"],
        responseMinutes: 35,
        dispatchFee: 65,
      },
    },
  } as unknown as WaasTenant;

  const fullVariant = buildTier1Variant(fullBentoTenant, emergencyTemplate);
  const { client, state } = createFakeSupabase({
    tenantSiteConfig: {
      tenant_id: fullBentoTenant.id,
      client_selected_template_slug: "emergency",
    },
  });
  await persistTier1Variant(fullBentoTenant.id, fullVariant, client);

  const persistedSections = state.tenantSiteConfig
    ?.active_sections_json as Array<{
    section: string;
    config?: Record<string, unknown>;
  }>;
  assert.deepEqual(state.variants[0]?.sections_json, persistedSections);

  const fullBento = persistedSections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.deepEqual(fullBento?.config?.brands, ["Kohler", "Rheem"]);
  assert.equal(fullBento?.config?.responseMinutes, 35);
  assert.equal(fullBento?.config?.dispatchFee, 65);
  assert.equal(fullBento?.config?.operatingHours, "Mon-Fri 8AM-5PM");
  assert.equal(fullBento?.config?.serviceArea, "Lake County, IL");

  // 2. Partial entered Bento: entered fields preserved ($0 dispatch fee included), unentered stays empty
  const partialTenant = {
    ...fullBentoTenant,
    id: "00000000-0000-4000-8000-000000000112",
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
      bento_emergency: {
        brands: ["Moen"],
        dispatchFee: 0,
      },
    },
  } as unknown as WaasTenant;

  const partialVariant = buildTier1Variant(partialTenant, emergencyTemplate);
  const partialBento = partialVariant.sections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.deepEqual(partialBento?.config?.brands, ["Moen"]);
  assert.equal(partialBento?.config?.dispatchFee, 0);
  assert.equal(partialBento?.config?.responseMinutes, undefined);

  // 3. No entered Bento fields: brands, responseMinutes, dispatchFee all stay empty
  const emptyTenant = {
    ...fullBentoTenant,
    id: "00000000-0000-4000-8000-000000000113",
    brand_config: {
      business_name: "Final Check Plumbing LLC",
      selected_template_slug: "emergency",
    },
  } as unknown as WaasTenant;

  const emptyVariant = buildTier1Variant(emptyTenant, emergencyTemplate);
  const emptyBento = emptyVariant.sections.find(
    (s) => s.section === "bento-emergency",
  );
  assert.equal(emptyBento?.config?.brands, undefined);
  assert.equal(emptyBento?.config?.responseMinutes, undefined);
  assert.equal(emptyBento?.config?.dispatchFee, undefined);
});
