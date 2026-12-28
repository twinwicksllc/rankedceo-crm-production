import test from "node:test";
import assert from "node:assert/strict";
import {
  ensureSiteTemplateRecord,
  extractSelectedTemplateSlugFromBrandConfig,
  resolveEffectiveSelectedTemplateSlug,
  upsertTenantSiteConfigWithFallback,
  type SiteTemplateDbClient,
} from "./site-template-db";

test("ensureSiteTemplateRecord auto-seeds missing PR #92 template ('emergency') instead of falling back to 'default'", async () => {
  const rows: Array<Record<string, unknown>> = [
    { id: "tpl-default-id", slug: "default", default_layout_json: [] },
  ];
  const upsertPayloads: Array<Record<string, unknown>> = [];

  const supabase: SiteTemplateDbClient = {
    from(table: string) {
      assert.equal(table, "site_templates");
      return {
        select() {
          return {
            eq(_col: string, val: unknown) {
              return {
                async maybeSingle() {
                  return {
                    data: rows.find((r) => r.slug === val) ?? null,
                    error: null,
                  };
                },
              };
            },
          };
        },
        upsert(payload: Record<string, unknown>) {
          upsertPayloads.push({ ...payload });
          return {
            select() {
              return {
                async maybeSingle() {
                  const inserted = { id: "tpl-emergency-uuid", ...payload };
                  rows.push(inserted);
                  return { data: inserted, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const rec = await ensureSiteTemplateRecord(supabase, "emergency");
  assert.deepEqual(rec, { id: "tpl-emergency-uuid", slug: "emergency" });
  assert.equal(upsertPayloads.length, 1);
  assert.equal(upsertPayloads[0].slug, "emergency");
  assert.equal(upsertPayloads[0].name, "24/7 Response");
  // Never passes non-UUID registry id
  assert.equal("id" in upsertPayloads[0], false);
  assert.ok(
    Array.isArray(upsertPayloads[0].default_layout_json) &&
      (upsertPayloads[0].default_layout_json as unknown[]).length > 0,
  );
});

test("ensureSiteTemplateRecord returns null for legacy 'default' and never seeds it", async () => {
  let called = false;
  const supabase: SiteTemplateDbClient = {
    from() {
      called = true;
      throw new Error("should not query for unregistered slug");
    },
  };
  assert.equal(await ensureSiteTemplateRecord(supabase, "default"), null);
  assert.equal(called, false);
});

test("upsertTenantSiteConfigWithFallback strips missing columns and FK-blocked slug without dropping active_sections_json", async () => {
  const seenPayloads: Array<Record<string, unknown>> = [];
  const supabase: SiteTemplateDbClient = {
    from(table: string) {
      assert.equal(table, "tenant_site_config");
      return {
        async upsert(payload: Record<string, unknown>) {
          seenPayloads.push({ ...payload });
          if ("ai_enhancement_status" in payload) {
            return {
              error: {
                message:
                  "Could not find the 'ai_enhancement_status' column of 'tenant_site_config' in the schema cache",
              },
            };
          }
          if ("client_selected_template_slug" in payload) {
            return {
              error: {
                message:
                  'insert or update on table "tenant_site_config" violates foreign key constraint "tenant_site_config_client_selected_template_slug_fkey"',
              },
            };
          }
          return { error: null };
        },
      };
    },
  };

  const res = await upsertTenantSiteConfigWithFallback(supabase, {
    tenant_id: "tenant-1",
    active_sections_json: [{ section: "hero", enabled: true, order: 1, config: {} }],
    client_selected_template_slug: "emergency",
    ai_enhancement_status: null,
  });

  assert.equal(res.error, null);
  assert.equal(seenPayloads.length, 3);
  const finalPayload = seenPayloads[2];
  assert.equal(finalPayload.tenant_id, "tenant-1");
  assert.ok(Array.isArray(finalPayload.active_sections_json));
  assert.equal("ai_enhancement_status" in finalPayload, false);
  assert.equal("client_selected_template_slug" in finalPayload, false);
});

test("resolveEffectiveSelectedTemplateSlug prefers real registered slug over legacy 'default'", () => {
  assert.equal(
    resolveEffectiveSelectedTemplateSlug({
      linkedSlug: "default",
      clientSelectedSlug: "default",
      brandConfig: { selected_template_slug: "emergency" },
      fallbackToRaw: true,
    }),
    "emergency",
  );
  assert.equal(
    extractSelectedTemplateSlugFromBrandConfig({
      selected_template_slug: "default",
    }),
    null,
  );
  assert.equal(
    extractSelectedTemplateSlugFromBrandConfig({
      selected_template_slug: "emergency",
    }),
    "emergency",
  );
});

test("resolveEffectiveSelectedTemplateSlug prefers registered client selection over stale linked slug", () => {
  assert.equal(
    resolveEffectiveSelectedTemplateSlug({
      linkedSlug: "modern",
      clientSelectedSlug: "emergency",
      brandConfig: { selected_template_slug: "bold" },
    }),
    "emergency",
  );
  // Falls back to linked slug when client selection is absent or legacy "default"
  assert.equal(
    resolveEffectiveSelectedTemplateSlug({
      linkedSlug: "bold",
      clientSelectedSlug: "default",
      brandConfig: { selected_template_slug: "emergency" },
    }),
    "bold",
  );
});

test("upsertTenantSiteConfigWithFallback returns an error when tenant_site_config table is missing", async () => {
  const supabase: SiteTemplateDbClient = {
    from() {
      return {
        async upsert() {
          return {
            error: {
              message:
                "Could not find the table 'public.tenant_site_config' in the schema cache",
            },
          };
        },
      };
    },
  };

  const res = await upsertTenantSiteConfigWithFallback(supabase, {
    tenant_id: "tenant-1",
    active_sections_json: [{ section: "hero", enabled: true, order: 1, config: {} }],
  });
  assert.ok(res.error, "missing tenant_site_config table must return an error");
  assert.match(res.error.message, /tenant_site_config/i);
});

test("upsertTenantSiteConfigWithFallback never strips required active_sections_json or template_id columns", async () => {
  for (const requiredCol of ["active_sections_json", "template_id"]) {
    let attempts = 0;
    const supabase: SiteTemplateDbClient = {
      from() {
        return {
          async upsert() {
            attempts += 1;
            return {
              error: {
                message: `Could not find the '${requiredCol}' column of 'tenant_site_config' in the schema cache`,
              },
            };
          },
        };
      },
    };

    const res = await upsertTenantSiteConfigWithFallback(supabase, {
      tenant_id: "tenant-1",
      template_id: "tpl-uuid",
      active_sections_json: [{ section: "hero", enabled: true, order: 1, config: {} }],
    });
    assert.ok(res.error, `missing required column ${requiredCol} must fail`);
    assert.equal(attempts, 1, `should not retry by stripping ${requiredCol}`);
  }
});

test("upsertTenantSiteConfigWithFallback returns an error if stripping optional columns leaves nothing to persist", async () => {
  const supabase: SiteTemplateDbClient = {
    from() {
      return {
        async upsert() {
          return {
            error: {
              message:
                "Could not find the 'ai_enhancement_status' column of 'tenant_site_config' in the schema cache",
            },
          };
        },
      };
    },
  };

  const res = await upsertTenantSiteConfigWithFallback(supabase, {
    tenant_id: "tenant-1",
    ai_enhancement_status: "in_progress",
    updated_at: "2026-12-27T00:00:00.000Z",
  });
  assert.ok(res.error, "must not report success when all persistable fields were stripped");
});
