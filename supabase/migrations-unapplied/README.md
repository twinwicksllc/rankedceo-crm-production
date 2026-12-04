# migrations-unapplied

Drafts that are NOT run by the Supabase CLI or the hosted Supabase Preview check (only `supabase/migrations/` is scanned). Nothing here has been applied to any database. To adopt a draft, review it, then `git mv` it into `supabase/migrations/` with a fresh version number in a separate PR. See `docs/engineering/MIGRATION_AUDIT_2026-12-04.md`.

- `20261204000000_record_live_only_crm_columns_DRAFT.sql`: records 9 columns that are live but defined in no migration. Safe and idempotent (no-ops where they exist).
- `20261204000001_catchup_crm_code_columns_DRAFT.sql`: adds 27 columns the CRM code writes but the live tables lack. Needs Tom's decision first (DEC-0030 deferred the CRM dashboard because the live model differs).
