-- 038_tenant_review_hold.sql
-- Project: rankedceo-waas (klgvdvryewykzlumbkei). Apply by hand (SQL editor), on QA first.
-- Additive and idempotent (ADD COLUMN IF NOT EXISTS). Nothing is dropped, backfilled or deleted.
--
-- Why: free-build-first funnel, job F3. Review is demoted to an internal quality/abuse queue.
-- An admin can HOLD a tenant: the prospect's launch path pauses (no checkout / launch button, the
-- portal shows a neutral "we'll be in touch"). A prospect who paid and then fails the internal check
-- is held for manual review (never auto-refunded or rejected). Hold and release are admin actions.
--
-- Columns:
--   review_hold          true while the tenant is held (default false)
--   review_hold_reason   admin-only note, never shown to the prospect
--   review_hold_at       when the current hold was placed
--   review_hold_by       who placed it: an admin user id, or 'system' (set by the F4 payment webhook)
--
-- Rollback:
--   ALTER TABLE public.tenants DROP COLUMN IF EXISTS review_hold,
--     DROP COLUMN IF EXISTS review_hold_reason,
--     DROP COLUMN IF EXISTS review_hold_at,
--     DROP COLUMN IF EXISTS review_hold_by;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS review_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS review_hold_reason text NULL,
  ADD COLUMN IF NOT EXISTS review_hold_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS review_hold_by text NULL;

CREATE INDEX IF NOT EXISTS idx_tenants_review_hold
  ON public.tenants (review_hold) WHERE review_hold = true;
