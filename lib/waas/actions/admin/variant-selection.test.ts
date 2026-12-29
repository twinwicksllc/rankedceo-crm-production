import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  getClientReviewSession,
  mixClientVariantsByReviewToken,
  selectClientVariantByReviewToken,
} from "./client-review";
import { generateAndStoreSiteVariants } from "./lifecycle";
import { generateAndStoreSiteVariantsUnguarded } from "./_generate-variants";
import { deploySite } from "./deploy";
import { loadSelectedVariantSectionsForDeploy } from "./_selected-variant";
import { applyTemplate } from "./site-settings";
import { applyTemplateUnguarded } from "./_apply-template";
import { getAdminClient } from "./_shared";
import { ADMIN_REQUIRED_ERROR } from "./_guard";
import { resolveClientEditSession } from "@/lib/waas/client-edit/edit-session";
import type { SectionConfig } from "@/lib/waas/templates/types";

const TENANT_ID = "11111111-1111-1111-1111-111111111111";
const REVIEW_TOKEN = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6";

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

interface FakeVariantRow {
  id: string;
  tenant_id: string;
  variant_index: number;
  variant_label: string;
  variant_rationale: string | null;
  template_slug: string;
  sections_json: SectionConfig[];
  status: "generated" | "sent_to_review" | "selected";
  updated_at: string;
}

interface FakeDbState {
  tenant: Record<string, unknown>;
  siteConfig: Record<string, unknown>;
  siteTemplates: Array<{ id: string; slug: string }>;
  variants: FakeVariantRow[];
  versions: Array<Record<string, unknown>>;
}

function makeVariantSections(headline: string): SectionConfig[] {
  return [
    {
      id: "hero-1",
      section: "hero",
      enabled: true,
      order: 1,
      config: { variant: "split" },
      content: { headline },
    },
    {
      id: "services-1",
      section: "services",
      enabled: true,
      order: 2,
      config: {},
      content: { headline: "Our Services" },
    },
    {
      id: "booking-1",
      section: "booking",
      enabled: true,
      order: 3,
      config: {},
      content: { headline: "Book Today" },
    },
  ];
}

function createInitialDbState(): FakeDbState {
  return {
    tenant: {
      id: TENANT_ID,
      slug: "rapid-plumbing",
      domain: "rapidplumbing.example",
      subdomain: "rapid-plumbing",
      status: "pending_review",
      legal_name: "Rapid Plumbing LLC",
      primary_trade: "Plumbing",
      target_industry: "Plumbing",
      target_location: "Austin, TX",
      city: "Austin",
      state: "TX",
      usp: "60-minute emergency arrival",
      calendly_url: null,
      submitted_by_email: "owner@rapidplumbing.example",
      brand_config: {
        business_name: "Rapid Plumbing LLC",
        selected_template_slug: "emergency",
        contact: {
          phone: "555-010-2470",
          email: "owner@rapidplumbing.example",
        },
      },
    },
    siteConfig: {
      tenant_id: TENANT_ID,
      client_review_token: REVIEW_TOKEN,
      template_id: "tpl-emergency-uuid",
      client_selected_template_slug: "emergency",
      active_sections_json: makeVariantSections("Old Active Default"),
      meta_title: "Rapid Plumbing LLC — 24/7 Emergency Plumbing",
      meta_description:
        "Fast 24/7 emergency plumbing in Austin, TX with licensed technicians ready around the clock.",
      og_image_url: null,
      custom_css: "",
      client_edit_session_started_at: "2026-12-27T00:00:00.000Z",
      client_approval_at: null,
      client_approval_locked: false,
      client_feedback_tone: null,
      client_feedback_cta_intensity: null,
      client_feedback_layout_preference: null,
      client_feedback_notes: null,
      client_feedback_submitted_at: null,
      client_mix_source_templates: null,
      client_mix_submitted_at: null,
    },
    siteTemplates: [
      { id: "tpl-emergency-uuid", slug: "emergency" },
      { id: "tpl-modern-uuid", slug: "modern" },
      { id: "tpl-bold-uuid", slug: "bold" },
    ],
    variants: [
      {
        id: "var-1",
        tenant_id: TENANT_ID,
        variant_index: 1,
        variant_label: "24/7 Response — Conversion-First",
        variant_rationale: "Direct CTA",
        template_slug: "emergency",
        sections_json: makeVariantSections("Variant 1 Conversion Headline"),
        status: "sent_to_review",
        updated_at: "2026-12-27T01:00:00.000Z",
      },
      {
        id: "var-2",
        tenant_id: TENANT_ID,
        variant_index: 2,
        variant_label: "24/7 Response — Brand Story",
        variant_rationale: "Credibility narrative",
        template_slug: "emergency",
        sections_json: makeVariantSections("Variant 2 Brand Story Headline"),
        status: "sent_to_review",
        updated_at: "2026-12-27T01:00:00.000Z",
      },
      {
        id: "var-3",
        tenant_id: TENANT_ID,
        variant_index: 3,
        variant_label: "24/7 Response — Authority Process",
        variant_rationale: "Process clarity",
        template_slug: "emergency",
        sections_json: makeVariantSections("Variant 3 Authority Headline"),
        status: "sent_to_review",
        updated_at: "2026-12-27T01:00:00.000Z",
      },
    ],
    versions: [],
  };
}

function applyQueryFilters<T extends object>(
  rows: T[],
  url: URL,
): T[] {
  let out = [...rows];
  const getField = (row: T, key: string): unknown =>
    (row as Record<string, unknown>)[key];

  for (const [key, rawVal] of url.searchParams.entries()) {
    if (key === "select" || key === "order" || key === "limit" || key === "on_conflict") {
      continue;
    }
    if (rawVal.startsWith("eq.")) {
      const target = rawVal.slice(3);
      out = out.filter((r) => String(getField(r, key)) === target);
    } else if (rawVal.startsWith("in.(") && rawVal.endsWith(")")) {
      const allowed = rawVal.slice(4, -1).split(",");
      out = out.filter((r) => allowed.includes(String(getField(r, key))));
    } else if (rawVal === "is.null") {
      out = out.filter((r) => getField(r, key) == null);
    }
  }

  // Real @supabase/postgrest-js joins chained `.order()` calls into one
  // comma-separated query param (`order=updated_at.desc,variant_index.asc`).
  const orderSpecs = url.searchParams
    .getAll("order")
    .flatMap((param) => param.split(","))
    .map((spec) => spec.trim())
    .filter(Boolean);
  if (orderSpecs.length > 0) {
    out.sort((a, b) => {
      for (const spec of orderSpecs) {
        const [col, dir] = spec.split(".");
        const av = getField(a, col);
        const bv = getField(b, col);
        if (av === bv) continue;
        const cmp =
          typeof av === "number" && typeof bv === "number"
            ? av - bv
            : String(av ?? "").localeCompare(String(bv ?? ""));
        if (cmp !== 0) return dir === "desc" ? -cmp : cmp;
      }
      return 0;
    });
  }

  const limitParam = url.searchParams.get("limit");
  if (limitParam) {
    out = out.slice(0, Number(limitParam));
  }
  return out;
}

function installFakePostgrest(db: FakeDbState) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const method = (init?.method ?? "GET").toUpperCase();
    const table = url.pathname.split("/rest/v1/")[1] ?? "";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const headers = new Headers(init?.headers);
    const accept = headers.get("accept") ?? "";
    const wantsSingleObject = accept.includes(
      "application/vnd.pgrst.object+json",
    );

    const jsonResponse = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "Content-Type": "application/json" },
      });

    // Honor real PostgREST single-object negotiation used by `.single()` and
    // `.maybeSingle()`: return a JSON object when exactly 1 row matches, or
    // HTTP 406 PGRST116 otherwise.
    const rowsResponse = (rows: unknown[], status = 200) => {
      if (wantsSingleObject) {
        if (rows.length === 1) {
          return jsonResponse(rows[0], status);
        }
        return jsonResponse(
          {
            code: "PGRST116",
            details: `The result contains ${rows.length} rows`,
            hint: null,
            message: "JSON object requested, multiple (or no) rows returned",
          },
          406,
        );
      }
      return jsonResponse(rows, status);
    };

    if (table === "tenants") {
      const matched = applyQueryFilters([db.tenant], url);
      if (method === "GET") return rowsResponse(matched);
      if (method === "PATCH") {
        Object.assign(db.tenant, Array.isArray(body) ? body[0] : body);
        return rowsResponse([db.tenant]);
      }
    }

    if (table === "site_templates") {
      if (method === "GET") {
        return rowsResponse(applyQueryFilters(db.siteTemplates, url));
      }
      if (method === "POST") {
        const record = Array.isArray(body) ? body[0] : body;
        const slug = String(record.slug);
        let row = db.siteTemplates.find((t) => t.slug === slug);
        if (!row) {
          row = { id: `tpl-${slug}-uuid`, slug };
          db.siteTemplates.push(row);
        }
        return rowsResponse([row]);
      }
    }

    if (table === "tenant_site_config") {
      const enrichConfig = (cfg: Record<string, unknown>) => {
        const linked = db.siteTemplates.find((t) => t.id === cfg.template_id);
        return {
          ...cfg,
          site_templates: linked ? { slug: linked.slug } : null,
        };
      };
      const matched = applyQueryFilters([db.siteConfig], url);
      if (method === "GET") {
        return rowsResponse(matched.map(enrichConfig));
      }
      if (method === "POST" || method === "PATCH") {
        Object.assign(db.siteConfig, Array.isArray(body) ? body[0] : body);
        return rowsResponse([enrichConfig(db.siteConfig)]);
      }
    }

    if (table === "tenant_site_variants") {
      if (method === "GET") {
        return rowsResponse(applyQueryFilters(db.variants, url));
      }
      if (method === "PATCH") {
        const matched = applyQueryFilters(db.variants, url);
        const patch = Array.isArray(body) ? body[0] : body;
        for (const row of matched) {
          Object.assign(row, patch);
        }
        return rowsResponse(matched);
      }
      if (method === "POST") {
        const incoming = Array.isArray(body) ? body : [body];
        for (const item of incoming) {
          const idx = db.variants.findIndex(
            (v) =>
              v.tenant_id === item.tenant_id &&
              v.variant_index === item.variant_index,
          );
          if (idx >= 0) {
            db.variants[idx] = { ...db.variants[idx], ...item };
          } else {
            db.variants.push({
              id: `var-${item.variant_index}`,
              ...item,
            });
          }
        }
        return rowsResponse(db.variants);
      }
    }

    if (table === "tenant_site_versions") {
      if (method === "GET") {
        return rowsResponse(applyQueryFilters(db.versions, url));
      }
      if (method === "POST") {
        const record = {
          id: `ver-${db.versions.length + 1}`,
          ...(Array.isArray(body) ? body[0] : body),
        };
        db.versions.push(record);
        return rowsResponse([record]);
      }
    }

    if (table === "tenant_site_deployments") {
      return rowsResponse([{ id: "dep-1" }]);
    }

    return rowsResponse([]);
  }) as typeof fetch;
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://waas.supabase.test";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";
  delete process.env.GEMINI_API_KEY;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(process.env)) {
    if (!(k in savedEnv)) delete process.env[k];
  }
  Object.assign(process.env, savedEnv);
});

// ---------------------------------------------------------------------------
// r5070070127 + r5070069953: Selecting variant index 2 when all 3 variants
// share the same template_slug selects ONLY variant 2, syncs tenant_site_config
// from variant 2's sections (not default template layout), and flows cleanly
// into review session, edit session, and deployment.
// ---------------------------------------------------------------------------

test("r5070070127 + r5070069953: selecting variant index 2 marks only variant 2 selected and syncs config from variant 2", async () => {
  const db = createInitialDbState();
  installFakePostgrest(db);

  const result = await selectClientVariantByReviewToken(
    REVIEW_TOKEN,
    "emergency",
    { tone: "professional", notes: "Love variant 2" },
    2,
  );
  assert.equal(result.success, true, result.error);

  // Common template_slug stays intact on all 3 variants, and ONLY variant 2 is selected.
  assert.deepEqual(
    db.variants.map((v) => ({
      variant_index: v.variant_index,
      template_slug: v.template_slug,
      status: v.status,
    })),
    [
      { variant_index: 1, template_slug: "emergency", status: "sent_to_review" },
      { variant_index: 2, template_slug: "emergency", status: "selected" },
      { variant_index: 3, template_slug: "emergency", status: "sent_to_review" },
    ],
  );

  // tenant_site_config.active_sections_json came from variant 2's generated sections,
  // NOT from generic template defaults or variant 1.
  const activeSections = db.siteConfig.active_sections_json as SectionConfig[];
  const hero = activeSections.find((s) => s.section === "hero");
  assert.equal(
    (hero?.content as Record<string, unknown> | undefined)?.headline,
    "Variant 2 Brand Story Headline",
  );
  // Variant rows' sections_json were never overwritten by template defaults.
  assert.equal(
    (db.variants[0].sections_json[0].content as Record<string, unknown>).headline,
    "Variant 1 Conversion Headline",
  );
  assert.equal(
    (db.variants[2].sections_json[0].content as Record<string, unknown>).headline,
    "Variant 3 Authority Headline",
  );

  // Review session reports selectedVariantIndex = 2.
  const reviewSession = await getClientReviewSession(REVIEW_TOKEN);
  assert.equal(reviewSession.success, true, reviewSession.error);
  assert.equal(reviewSession.data?.selectedVariantIndex, 2);

  // Edit session resolves selectedVariantIndex = 2 (NOT variant 1!).
  const editSession = await resolveClientEditSession(REVIEW_TOKEN);
  assert.equal(editSession.ok, true);
  if (editSession.ok) {
    assert.equal(editSession.session.selectedVariantIndex, 2);
    assert.equal(editSession.session.selectedTemplateSlug, "emergency");
  }

  // Deployment's selected-variant reader loads variant 2's sections (NOT variant 1's),
  // while the public `deploySite` server action stays guarded by `adminGuard()`.
  const unauthedDeploy = await deploySite(TENANT_ID);
  assert.equal(unauthedDeploy.success, false);
  assert.equal(unauthedDeploy.error, ADMIN_REQUIRED_ERROR);

  const deployedSections = await loadSelectedVariantSectionsForDeploy(
    getAdminClient(),
    TENANT_ID,
  );
  assert.ok(deployedSections, "selected variant sections must be resolved for deploy");
  const deployedHero = deployedSections?.find((s) => s.section === "hero");
  assert.equal(
    (deployedHero?.content as Record<string, unknown> | undefined)?.headline,
    "Variant 2 Brand Story Headline",
  );
  const deploySrc = readFileSync("lib/waas/actions/admin/deploy.ts", "utf8");
  assert.ok(
    /loadSelectedVariantSectionsForDeploy\(\s*supabase,\s*tenantId,?\s*\)/.test(
      deploySrc,
    ),
  );
});

test("r5070070127 + r5070069953: mixClientVariantsByReviewToken with primary variant index 3 selects only variant 3 and syncs its sections", async () => {
  const db = createInitialDbState();
  installFakePostgrest(db);

  const result = await mixClientVariantsByReviewToken(
    REVIEW_TOKEN,
    "emergency",
    ["24/7 Response — Brand Story"],
    { notes: "Blend authority with brand story" },
    3,
  );
  assert.equal(result.success, true, result.error);

  assert.deepEqual(
    db.variants.map((v) => ({ index: v.variant_index, status: v.status })),
    [
      { index: 1, status: "sent_to_review" },
      { index: 2, status: "sent_to_review" },
      { index: 3, status: "selected" },
    ],
  );

  const activeSections = db.siteConfig.active_sections_json as SectionConfig[];
  const hero = activeSections.find((s) => s.section === "hero");
  assert.equal(
    (hero?.content as Record<string, unknown> | undefined)?.headline,
    "Variant 3 Authority Headline",
  );
  assert.deepEqual(db.siteConfig.client_mix_source_templates, [
    "24/7 Response — Brand Story",
  ]);
});

test("r5070070127: selecting an unknown explicit variant index fails without mutating state", async () => {
  const db = createInitialDbState();
  db.variants[1].status = "selected";
  installFakePostgrest(db);

  const result = await selectClientVariantByReviewToken(
    REVIEW_TOKEN,
    "emergency",
    undefined,
    99,
  );
  assert.equal(result.success, false);
  assert.match(result.error ?? "", /not found/i);
  assert.equal(db.variants[1].status, "selected");
});

test("r5070070127: review UI carries variantIndex through page, badges, and selection actions", () => {
  const pageSrc = readFileSync("app/review/[tenantId]/page.tsx", "utf8");
  const clientSrc = readFileSync(
    "app/review/[tenantId]/review-client.tsx",
    "utf8",
  );
  assert.ok(
    /initialSelectedVariantIndex=\{session\.selectedVariantIndex\}/.test(
      pageSrc,
    ),
  );
  assert.ok(/selectedVariantIndex === variant\.variantIndex/.test(clientSrc));
  assert.ok(/handleSelect\(\s*variant\.slug,\s*variant\.variantIndex/.test(clientSrc));
  assert.ok(
    /mixClientVariantsByReviewToken\([\s\S]*primaryVariant\.variantIndex/.test(
      clientSrc,
    ),
  );
});

// ---------------------------------------------------------------------------
// r5070070340: generateAndStoreSiteVariants resolves current tenant_site_config
// selection and passes it as the 3rd argument to generateSiteVariants so
// applying a different template does not regenerate back to stale brand_config.
// ---------------------------------------------------------------------------

test("r5070070340: generateAndStoreSiteVariants uses tenant_site_config template instead of stale brand_config choice", async () => {
  const db = createInitialDbState();
  // Onboarding originally chose "emergency" (still in brand_config),
  // then admin applied "modern" to tenant_site_config.
  db.siteConfig.template_id = "tpl-modern-uuid";
  db.siteConfig.client_selected_template_slug = "modern";
  installFakePostgrest(db);

  // Public server action stays admin-guarded without a platform-admin session.
  const denied = await generateAndStoreSiteVariants(TENANT_ID, "Refresh copy");
  assert.equal(denied.success, false);
  assert.equal(denied.error, ADMIN_REQUIRED_ERROR);

  const res = await generateAndStoreSiteVariantsUnguarded(
    TENANT_ID,
    "Refresh copy",
  );
  assert.equal(res.success, true, res.error);
  assert.equal(db.variants.length, 3);
  for (const v of db.variants) {
    assert.equal(
      v.template_slug,
      "modern",
      `variant ${v.variant_index} must use applied tenant_site_config template "modern", not stale brand_config "emergency"`,
    );
  }
});

test("r5070070340: generateAndStoreSiteVariants honors linked site_templates.slug when client_selected_template_slug was cleared", async () => {
  const db = createInitialDbState();
  // E.g. after reopenVariantReviewCycle cleared client_selected_template_slug,
  // tenant_site_config.template_id still points to "bold" while brand_config still says "emergency".
  db.siteConfig.template_id = "tpl-bold-uuid";
  db.siteConfig.client_selected_template_slug = null;
  installFakePostgrest(db);

  const res = await generateAndStoreSiteVariantsUnguarded(TENANT_ID);
  assert.equal(res.success, true, res.error);
  for (const v of db.variants) {
    assert.equal(v.template_slug, "bold");
  }
});

test("r5079928876: generateAndStoreSiteVariants preserves stored bento-emergency values from active_sections_json and selected variant", async () => {
  // 1. Primary path: tenant_site_config.active_sections_json holds tenant-entered
  //    Bento config (brands, responseMinutes, dispatchFee, operatingHours, serviceArea).
  const db = createInitialDbState();
  db.siteConfig.active_sections_json = [
    ...makeVariantSections("Old Active Default"),
    {
      id: "bento-1",
      section: "bento-emergency",
      enabled: true,
      order: 4,
      config: {
        brands: ["Kohler", "Moen"],
        responseMinutes: 30,
        dispatchFee: 75,
        operatingHours: "Mon-Fri 7AM-6PM",
        serviceArea: "Austin and Travis County",
      },
      content: {},
    },
  ];
  installFakePostgrest(db);

  const res = await generateAndStoreSiteVariantsUnguarded(
    TENANT_ID,
    "Refresh copy",
  );
  assert.equal(res.success, true, res.error);
  assert.equal(db.variants.length, 3);
  for (const v of db.variants) {
    const bento = v.sections_json.find((s) => s.section === "bento-emergency");
    assert.ok(bento, `variant ${v.variant_index} must include bento-emergency`);
    const cfg = bento.config as Record<string, unknown>;
    assert.deepEqual(cfg.brands, ["Kohler", "Moen"]);
    assert.equal(cfg.responseMinutes, 30);
    assert.equal(cfg.dispatchFee, 75);
    assert.equal(cfg.operatingHours, "Mon-Fri 7AM-6PM");
    assert.equal(cfg.serviceArea, "Austin and Travis County");
  }

  // 2. Fallback path: active_sections_json lacks Bento fields while the tenant's
  //    selected variant in tenant_site_variants carries client-edited Bento values.
  const dbFallback = createInitialDbState();
  dbFallback.variants[1].status = "selected";
  dbFallback.variants[1].sections_json = [
    ...makeVariantSections("Variant 2 Edited"),
    {
      id: "bento-selected",
      section: "bento-emergency",
      enabled: true,
      order: 4,
      config: {
        brands: ["Bradford White", "Navien"],
        responseMinutes: 25,
        dispatchFee: 65,
      },
      content: {},
    },
  ];
  installFakePostgrest(dbFallback);

  const fallbackRes = await generateAndStoreSiteVariantsUnguarded(TENANT_ID);
  assert.equal(fallbackRes.success, true, fallbackRes.error);
  for (const v of dbFallback.variants) {
    const bento = v.sections_json.find((s) => s.section === "bento-emergency");
    assert.ok(bento);
    const cfg = bento.config as Record<string, unknown>;
    assert.deepEqual(cfg.brands, ["Bradford White", "Navien"]);
    assert.equal(cfg.responseMinutes, 25);
    assert.equal(cfg.dispatchFee, 65);
  }

  // 3. No stored Bento values -> regeneration must NOT fabricate optional values.
  const dbFresh = createInitialDbState();
  installFakePostgrest(dbFresh);

  const freshRes = await generateAndStoreSiteVariantsUnguarded(TENANT_ID);
  assert.equal(freshRes.success, true, freshRes.error);
  for (const v of dbFresh.variants) {
    const bento = v.sections_json.find((s) => s.section === "bento-emergency");
    assert.ok(bento);
    const cfg = bento.config as Record<string, unknown>;
    assert.equal(cfg.brands, undefined);
    assert.equal(cfg.responseMinutes, undefined);
    assert.equal(cfg.dispatchFee, undefined);
  }
});

test("r5070069953: site-settings.ts applyTemplate updates tenant_site_config without mutating or retagging tenant_site_variants", async () => {
  const db = createInitialDbState();
  db.variants[1].status = "selected";
  installFakePostgrest(db);

  // Public server action enforces adminGuard() and delegates to applyTemplateUnguarded.
  const denied = await applyTemplate(TENANT_ID, "modern");
  assert.equal(denied.success, false);
  assert.equal(denied.error, ADMIN_REQUIRED_ERROR);
  const siteSettingsSrc = readFileSync(
    "lib/waas/actions/admin/site-settings.ts",
    "utf8",
  );
  assert.ok(/return applyTemplateUnguarded\(tenantId, templateSlug\)/.test(siteSettingsSrc));

  const res = await applyTemplateUnguarded(TENANT_ID, "modern");
  assert.equal(res.success, true, res.error);

  assert.equal(db.siteConfig.template_id, "tpl-modern-uuid");
  assert.equal(db.siteConfig.client_selected_template_slug, "modern");

  // None of the variant rows were overwritten or retagged.
  assert.deepEqual(
    db.variants.map((v) => ({
      index: v.variant_index,
      slug: v.template_slug,
      status: v.status,
      headline: (v.sections_json[0].content as Record<string, unknown>).headline,
    })),
    [
      {
        index: 1,
        slug: "emergency",
        status: "sent_to_review",
        headline: "Variant 1 Conversion Headline",
      },
      {
        index: 2,
        slug: "emergency",
        status: "selected",
        headline: "Variant 2 Brand Story Headline",
      },
      {
        index: 3,
        slug: "emergency",
        status: "sent_to_review",
        headline: "Variant 3 Authority Headline",
      },
    ],
  );
});
