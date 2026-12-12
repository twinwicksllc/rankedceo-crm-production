-- 037_tenant_funnel_stage.sql
-- Project: rankedceo-waas (klgvdvryewykzlumbkei). Apply by hand (SQL editor), on QA first.
-- Additive and idempotent: ADD COLUMN IF NOT EXISTS, CREATE INDEX IF NOT EXISTS, and a backfill that
-- only touches rows whose funnel_stage is still NULL. Safe to run twice. Nothing is dropped or deleted.
--
-- Why: free-build-first funnel (plans/funnel-free-build-plan.md, job F1). The prospect-facing
-- journey onboarded -> free_build_ready -> paid_in_polish_queue -> live is tracked in its own column
-- so the tenants.status enum (onboarding | pending_review | active | suspended | cancelled) is not
-- touched. The public host resolver, the lead form and booking mode key on status = 'active'.
--
-- Columns:
--   funnel_stage                 NULL while status = 'onboarding' (steps not finished)
--   funnel_stage_updated_at      when funnel_stage last changed
--   launch_paid_at               when the one-time launch payment was confirmed (set by the webhook, F4)
--   launch_checkout_session_id   Stripe Checkout Session id of that payment; partial unique index so a
--                                replayed webhook can never be applied to two tenants (F4 idempotency)
--
-- Backfill rules (applied only where funnel_stage IS NULL):
--   status = 'active'                                      -> live
--   onboarding_completed and a tenant_site_variants row     -> free_build_ready
--   onboarding_completed                                   -> onboarded
--   anything else                                          -> stays NULL
-- paid_in_polish_queue is never backfilled: no tenant has paid the launch fee yet.
--
-- Rollback:
--   DROP INDEX IF EXISTS public.idx_tenants_funnel_stage;
--   DROP INDEX IF EXISTS public.uq_tenants_launch_checkout_session_id;
--   ALTER TABLE public.tenants DROP COLUMN IF EXISTS funnel_stage,
--     DROP COLUMN IF EXISTS funnel_stage_updated_at,
--     DROP COLUMN IF EXISTS launch_paid_at,
--     DROP COLUMN IF EXISTS launch_checkout_session_id;

BEGIN;

ALTER TABLE public.tenants
  ADD COLUMN IF NOT EXISTS funnel_stage text,
  ADD COLUMN IF NOT EXISTS funnel_stage_updated_at timestamptz,
  ADD COLUMN IF NOT EXISTS launch_paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS launch_checkout_session_id text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'tenants_funnel_stage_check' AND conrelid = 'public.tenants'::regclass
  ) THEN
    ALTER TABLE public.tenants
      ADD CONSTRAINT tenants_funnel_stage_check
      CHECK (funnel_stage IS NULL OR funnel_stage IN
        ('onboarded', 'free_build_ready', 'paid_in_polish_queue', 'live'));
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_tenants_funnel_stage
  ON public.tenants (funnel_stage)
  WHERE funnel_stage IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_tenants_launch_checkout_session_id
  ON public.tenants (launch_checkout_session_id)
  WHERE launch_checkout_session_id IS NOT NULL;

-- Backfill (one statement; CASE decides the stage, rows that map to NULL are left alone).
UPDATE public.tenants t
SET funnel_stage = s.stage,
    funnel_stage_updated_at = now()
FROM (
  SELECT t2.id,
         CASE
           WHEN t2.status::text = 'active' THEN 'live'
           WHEN t2.onboarding_completed
                AND EXISTS (SELECT 1 FROM public.tenant_site_variants v WHERE v.tenant_id = t2.id)
             THEN 'free_build_ready'
           WHEN t2.onboarding_completed THEN 'onboarded'
           ELSE NULL
         END AS stage
  FROM public.tenants t2
  WHERE t2.funnel_stage IS NULL
) s
WHERE t.id = s.id
  AND s.stage IS NOT NULL;

COMMIT;
