-- READ-ONLY. Run in the WaaS project (rankedceo-waas) SQL editor.
--
-- Lists every column the admin actions (lib/waas/actions/admin/*.ts) select,
-- filter on or write that does NOT exist in the WaaS project. The list was
-- extracted from the code by pattern (select strings, eq/in/is/order filters
-- and update/insert/upsert object keys), so treat a row as "check this", not as
-- proof; the rows still need a look at the call site.
--
-- Result on 2026-12-11 (before the admin client switch): 9 rows:
--   domain_requests: actioned_at, actioned_by, admin_notes, notes,
--                    status_history, workflow_status      (migration 017)
--   site_templates:  default_layout_json                  (008 table shape)
--   tenants:         plan_interval, stripe_subscription_id (migration 020)
-- Columns read from wildcard (select "*") results are listed too, because the
-- select string alone does not name them: tenants.source_audit_id
-- (getTenantDetail, tenants.ts).
-- Zero rows means the admin surface is schema-compatible with this project.

with want(t, c) as (
  values
    ('audits','competitor_urls'),
    ('audits','completed_at'),
    ('audits','created_at'),
    ('audits','id'),
    ('audits','report_data'),
    ('audits','requestor_email'),
    ('audits','status'),
    ('audits','target_url'),
    ('domain_requests','actioned_at'),
    ('domain_requests','actioned_by'),
    ('domain_requests','admin_notes'),
    ('domain_requests','created_at'),
    ('domain_requests','domain_name'),
    ('domain_requests','extension'),
    ('domain_requests','full_domain'),
    ('domain_requests','id'),
    ('domain_requests','notes'),
    ('domain_requests','priority'),
    ('domain_requests','status'),
    ('domain_requests','status_history'),
    ('domain_requests','tenant_id'),
    ('domain_requests','updated_at'),
    ('domain_requests','workflow_status'),
    ('leads','created_at'),
    ('leads','id'),
    ('site_templates','default_layout_json'),
    ('site_templates','id'),
    ('site_templates','slug'),
    ('tenant_site_config','active_sections_json'),
    ('tenant_site_config','client_feedback_cta_intensity'),
    ('tenant_site_config','client_feedback_layout_preference'),
    ('tenant_site_config','client_feedback_notes'),
    ('tenant_site_config','client_feedback_submitted_at'),
    ('tenant_site_config','client_feedback_tone'),
    ('tenant_site_config','client_mix_source_templates'),
    ('tenant_site_config','client_mix_submitted_at'),
    ('tenant_site_config','client_regen_count'),
    ('tenant_site_config','client_regen_quota'),
    ('tenant_site_config','client_review_token'),
    ('tenant_site_config','client_selected_at'),
    ('tenant_site_config','client_selected_template_slug'),
    ('tenant_site_config','custom_css'),
    ('tenant_site_config','deployed_at'),
    ('tenant_site_config','deployment_url'),
    ('tenant_site_config','last_preview_at'),
    ('tenant_site_config','meta_description'),
    ('tenant_site_config','meta_title'),
    ('tenant_site_config','og_image_url'),
    ('tenant_site_config','seo_keywords'),
    ('tenant_site_config','seo_keywords_provider'),
    ('tenant_site_config','seo_last_generated_at'),
    ('tenant_site_config','template_id'),
    ('tenant_site_config','tenant_id'),
    ('tenant_site_config','updated_at'),
    ('tenant_site_deployments','created_at'),
    ('tenant_site_deployments','deployed_by'),
    ('tenant_site_deployments','deployment_payload_json'),
    ('tenant_site_deployments','id'),
    ('tenant_site_deployments','source_version_id'),
    ('tenant_site_deployments','tenant_id'),
    ('tenant_site_variants','generated_at'),
    ('tenant_site_variants','generation_notes'),
    ('tenant_site_variants','id'),
    ('tenant_site_variants','sections_json'),
    ('tenant_site_variants','status'),
    ('tenant_site_variants','template_slug'),
    ('tenant_site_variants','tenant_id'),
    ('tenant_site_variants','updated_at'),
    ('tenant_site_variants','variant_index'),
    ('tenant_site_variants','variant_label'),
    ('tenant_site_variants','variant_rationale'),
    ('tenant_site_versions','change_source'),
    ('tenant_site_versions','created_at'),
    ('tenant_site_versions','id'),
    ('tenant_site_versions','snapshot_json'),
    ('tenant_site_versions','summary'),
    ('tenant_site_versions','template_slug'),
    ('tenant_site_versions','tenant_id'),
    ('tenant_variant_regenerations','client_note'),
    ('tenant_variant_regenerations','created_at'),
    ('tenant_variant_regenerations','generation_index'),
    ('tenant_variant_regenerations','id'),
    ('tenant_variant_regenerations','is_selected'),
    ('tenant_variant_regenerations','sections_json'),
    ('tenant_variant_regenerations','template_slug'),
    ('tenant_variant_regenerations','tenant_id'),
    ('tenants','brand_config'),
    ('tenants','calendly_url'),
    ('tenants','created_at'),
    ('tenants','deleted_at'),
    ('tenants','domain'),
    ('tenants','financing_enabled'),
    ('tenants','id'),
    ('tenants','legal_name'),
    ('tenants','package_tier'),
    ('tenants','plan_interval'),
    ('tenants','primary_trade'),
    ('tenants','slug'),
    ('tenants','source_audit_id'),
    ('tenants','status'),
    ('tenants','stripe_subscription_id'),
    ('tenants','subdomain'),
    ('tenants','submitted_by_email'),
    ('tenants','target_industry'),
    ('tenants','target_location'),
    ('tenants','updated_at'),
    ('tenants','usp')
)
select w.t as table_name, w.c as missing_column
from want w
left join information_schema.columns i
  on i.table_schema = 'public' and i.table_name = w.t and i.column_name = w.c
where i.column_name is null
order by 1, 2;
