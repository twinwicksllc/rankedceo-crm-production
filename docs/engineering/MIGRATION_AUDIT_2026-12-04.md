# Migration existence audit, 2026-12-04 (read-only; nothing applied)

**Update (2026-12-04, later): this document is a pre-repair snapshot.** Everything below describing the repair, the calendar migration and the hold on applying anything is how things stood when the audit was written. The repair is now done: the migrations were applied, the migration history holds the 47 local versions, and PR #349 is merged. See DEC-0034 in `DECISIONS.md` for the current state.

**Status after Tom's decisions (2026-12-04):** the two draft SQL files are now real versioned migrations in `supabase/migrations/` (`20261204000000_record_live_only_crm_columns.sql`, `20261204000001_catchup_crm_code_columns.sql`). **Nothing has been applied to production and nothing may be until Tom gives an explicit go-ahead for the repair run** (row counts and backup check are done: see sections 4 and 5). The calendar migration `20260702000000` is approved to apply and stays pending until then.

Live project: `wcednzaxmxwfiijzmjmx` (RankedCEO-CRM, comingled with the eBay listing app and legacy ListrAssistr data). Method: parsed the 45 versioned files in `supabase/migrations` into their net objects (tables, columns, functions, policies, indexes, triggers; later DROPs and renames applied), then compared against catalog-only queries (`information_schema`, `pg_proc`, `pg_policies`, `pg_indexes`, `pg_trigger`). No data was read, exported or changed. WaaS project is out of scope.

**Limits.** The parser is a heuristic (+/- a few). Policy comparison is unreliable because 000012-000014 and 004 rewrite policies with dynamic SQL; I report only that every CRM table has RLS on and at least one policy live. Types, constraints, grants, and FKs were not compared. The "needed by code" flag is a file-level search for the column name in files that query the table, so it over-counts (for example `metadata` on accounts/users is Stripe metadata, not the column).

## 1. Totals (files vs live)
| Object | In files (net) | Missing live |
|---|---|---|
| Tables | 42 | 1 (`calendar_provider_connections`) |
| Columns | 760 defined | 102 across 14 tables (+14 in the missing table) |
| Functions | 32 | 7 |
| Indexes | 178 | 64 |
| Triggers | 16 | 4 |
| Policies | 110 | not comparable (dynamic SQL), see limits |

Live but not in any file: 9 columns (accounts 4, industry_leads 3, users 2), 31 functions, 54 tables/views (section 4).

## 2. Per-file disposition (45 files)
Files not listed in the gap table have no gaps in tables, columns, functions or triggers and are **MARK APPLIED**.

| File | Gaps found | Disposition | Why |
|---|---|---|---|
| `000001_create_users_and_accounts.sql` | 1 cols; 1 idx | **MARK APPLIED** | Superseded: users.full_name is `name` live; one minor index. |
| `000003_safe_create_users_accounts.sql` | fn: handle_user_delete | **MARK APPLIED** | handle_user_delete not live and no code calls it; treated as obsolete. Tom to confirm. |
| `000005_fix_users_accounts_with_correct_schema.sql` | 10 cols; 3 idx | **MARK APPLIED** | 9 accounts columns are obsolete: not live and no code uses them (DB_CONSOLIDATION_PLAN section 3 says the same). |
| `0000085_baseline_forward_referenced_crm_tables.sql` | fn: update_deals_updated_at; 14 idx | **MARK APPLIED** | Only performance indexes and an unused function are missing (its trigger is live). Optional index catch-up listed below. |
| `20240116000000_create_activities.sql` | 8 cols; 5 idx | **CATCH-UP THEN MARK APPLIED** | Code writes title, description, status, due_date, updated_at on activities. See draft SQL. |
| `20240116000001_create_campaigns.sql` | 53 cols; fn: calculate_campaign_analytics, trigger_campaign_analytics; trg: update_campaign_sequences_updated_at; 19 idx | **CATCH-UP (PARTIAL) THEN MARK APPLIED** | Live campaigns model differs. Add only the 7 code-referenced columns; the other 46 are unreferenced/obsolete. DEC-0030 defers the dashboard. |
| `20240116000003_create_forms.sql` | 15 cols; fn: generate_form_public_url; trg: update_form_fields_updated_at, trigger_generate_form_public_url; 7 idx | **CATCH-UP (PARTIAL) THEN MARK APPLIED** | form-service.ts writes all 15 missing forms columns. Needs Tom decision (DEC-0030). |
| `20240222000000_create_industry_leads.sql` | 14 cols; trg: handle_industry_leads_updated_at; 7 idx | **MARK APPLIED** | Superseded: renamed by 20240301000005 to lead_*; code uses buildQuoteLeadRow for the live shape. |
| `20240222000001_verify_smile_setup.sql` | fn: get_current_smile_account_id; 2 idx | **MARK APPLIED** | Superseded: live has get_smile_account_id (rename). |
| `20240222000004_smile_assessments_clean_slate.sql` | 2 idx | **MARK APPLIED** | Only 2 indexes missing; low value. |
| `20240301000001_create_agent_conversations.sql` | 1 cols | **CATCH-UP THEN MARK APPLIED** | agent-conversation-service.ts upserts `metadata`; the column is missing, so a call that passes metadata fails. |
| `20240308000000_ensure_industry_leads_ready.sql` | 1 idx | **MARK APPLIED** | Superseded with industry_leads. |
| `20260702000000_add_calendar_provider_routing.sql` | fn: prevent_appointment_overlap; 3 idx; table + 2 policies | **LEAVE PENDING; APPLY DELIBERATELY** | Whole table, function and trigger missing live; calendar-routing-service.ts calls it and ignores the error. Idempotent file; apply as is on Tom's go. |

No-gap files (**MARK APPLIED**): 32 of 45.

## 3. Forward gaps, classified
**A. Genuinely missing and used by CRM code (catch-up: `supabase/migrations/20261204000001_catchup_crm_code_columns.sql`):**
- `calendar_provider_connections` (14 cols, 3 indexes, 2 policies, trigger) and `prevent_appointment_overlap()`: the existing file `20260702000000` is idempotent and is the fix; **Tom approved applying it to production, on hold** until the backup and row-count checks clear.
- activities: title, description, status, due_date, updated_at (5).
- forms: description, status, public_url, thank_you_message, submit_button_text, submit_button_color, background_color, allow_multiple_submissions, collect_email, send_notification_email, notification_emails (11); form_fields: field_label, field_key; form_submissions: submission_data, submitted_at.
- campaigns: description, subject, body, created_by; email_templates: body, created_by; campaign_emails: body.
- agent_conversations.metadata (1).
That is 28 columns (corrected 2026-12-04; an earlier version of this doc said 27, and the 9 recorded plus these 28 make 37 in total, not 36). **Approved by Tom:** the CRM is still developing and no campaigns exist yet, so DEC-0030's caution no longer holds back these columns; migration `20261204000001` adds them (nullable, defaults only, no constraints).

**B. Obsolete or superseded (do not recreate):**
- industry_leads (14 cols, 7+1 indexes, trigger `handle_industry_leads_updated_at`): renamed to lead_name/lead_email/lead_phone and folded into `metadata` by `20240301000005`; live has `on_industry_leads_updated` and `handle_industry_updated_at()`.
- accounts 9 (billing_email, deleted_at, deleted_by, is_active, is_deleted, logo_url, metadata, user_count, website_url): no code uses them; DB_CONSOLIDATION_PLAN section 3 lists them as absent.
- users.full_name (live `name`), users.metadata; smile_assessments *_backup (temporary); get_current_smile_account_id (live `get_smile_account_id`); `update_deals_updated_at()` (trigger is live); handle_user_delete.
- campaign_analytics 11, campaign_sequences 9, campaign_sequence_executions 5, remaining campaigns (13), campaign_emails (8): no code reads them; live uses a different model. Treat as obsolete unless the dashboard project revives them.
- 64 indexes: mostly attached to the obsolete columns above; the ones on live columns are optional performance indexes (listed in the appendix SQL comment).

**C. eBay listing app scope:** none of the 45 files' gaps belong to it. But `000020_enable_rls_category_mappings.sql` touches `category_mappings`, an eBay-side table; that file is in the CRM history. Flag for the separation.

## 4. Reverse direction: live but not in any file
**Columns (9, all CRM): record them.** accounts: is_pool_account bool default false, onboarding_data jsonb default '{}', platform_type text default 'CRM', stripe_subscription_id varchar. industry_leads: created_at timestamptz not null default now(), metadata jsonb default '{}', problem_description jsonb default '{}'. users: base_commission_rate numeric, title text. The record-only migration `20261204000000` makes a fresh replay match production.

**Tables/views (54 beyond the 42 file-defined; classification by code references, RLS pattern and repo docs):**
| Class | Count | Tables |
|---|---|---|
| WaaS copies left in CRM (WaaS project is the source of truth) | 13 | audits, leads, tenants, tenant_site_config, tenant_site_deployments, tenant_site_variants, tenant_site_versions, client_domain_change_requests, client_uploaded_assets, client_variant_edit_events, domain_requests, site_templates, notification_log |
| eBay listing app (inference: names, no CRM code calls, repo doc says so) | 32 | ebay_browse_call_log, ebay_items_refresh_outcomes, ebay_rate_limit_polls, ebay_taxonomy_cache, ebay_taxonomy_meta, category_aspects_cache, category_hygiene_log, competitor_prices, drafts, gemini_usage, knowledge_base, listing_cogs, listing_edits_log, listing_financials, lookup_decisions, market_price_history, market_watches, optimization_history, reprice_rules, spot_price_cache, test_items, user_active_listings, org_invitations, org_members, organizations, profiles, subscriptions, support_tickets, usage_tracking, analysis_attempts, cost_alerts, domain_quality_metrics (view) |
| Unknown (CRM-style account RLS, no code calls, no file): Tom's calls | 9 | **Keep:** commission_events, commission_payouts, commission_schemes (planned CRM commissions feature, unused today); billing_usage (believed to be an AI-usage aggregator). **Keep pending row counts:** audit_logs (unsure what for), email_domains (CRM or website builder, unsure). **Flag for removal or deferral pending row counts:** suppression_list, sequence_steps (neither CRM nor eBay lister). `imports`: not yet ruled on. No table is dropped or changed by this PR. |
Also `smile_assessments` is live and file-defined (a parser artifact, not a gap). `category_mappings` is live; see C.

**Functions (31, not in files):** eBay: match_ebay_categories, match_knowledge_base, find_duplicate_mappings, find_rotted_mappings, increment_sku_sequence, get_users_for_inventory_sync, get_watches_due_for_refresh, get_next_competitor_price_batch, get_free_tier_window_start, accept_invitation, is_org_member, is_org_owner, get_user_org_id, set_ebay_taxonomy_cache_updated_at, set_ebay_taxonomy_meta_updated_at, set_listing_cogs_updated_at, set_listing_financials_updated_at, set_market_watches_updated_at, set_reprice_rules_updated_at. WaaS: capture_audit_lead, create_prospect_audit, expire_old_audits, get_audit_status, resolve_tenant_by_hostname, update_tenants_updated_at, update_client_domain_change_requests_updated_at, waas_set_updated_at. CRM: get_smile_account_id, get_smile_pool_account_id, submit_smile_assessment_with_pool, handle_industry_updated_at (record-only candidates).

## 5. Decisions (Tom, 2026-12-04)
1. **28-column catch-up: approved in full** (no campaigns exist; nothing to protect).
2. **Apply `20260702000000` (calendar_provider_connections, prevent_appointment_overlap): approved**, on hold until the backup check and row counts are in.
3. **The 9 unknown tables:** see section 4. Row counts reported by Tom: 0 rows in all 9, so the classifications stand.
4. **`handle_user_delete` is obsolete:** confirmed; no recreate.

**Backup check (Tom, screenshot of Dashboard > Database > Backups, RankedCEO-CRM, 2026-12-04):** daily physical backups are running; the most recent is 2026-12-04 06:24:40 UTC and each is restorable. PITR status was not visible (the Point in time tab was not shown), so the confirmed back-out path is a restore to a daily snapshot: all-or-nothing back to the snapshot time, so any change after 06:24:40 UTC on the day of the run would be lost on restore. Storage objects are not included in the backups.

**Still open:** Tom's explicit go-ahead for the repair run (path (b), the two new migrations, and `20260702000000`). Nothing is applied or merged until then.

## 6. Queries Tom can run if wanted (my connection can run catalog reads; these are for row evidence I deliberately did not pull)
```sql
-- are the 9 unknown tables empty? (counts only)
select 'audit_logs' t, count(*) from audit_logs union all select 'billing_usage', count(*) from billing_usage union all select 'commission_events', count(*) from commission_events union all select 'commission_payouts', count(*) from commission_payouts union all select 'commission_schemes', count(*) from commission_schemes union all select 'email_domains', count(*) from email_domains union all select 'imports', count(*) from imports union all select 'sequence_steps', count(*) from sequence_steps union all select 'suppression_list', count(*) from suppression_list;
```
