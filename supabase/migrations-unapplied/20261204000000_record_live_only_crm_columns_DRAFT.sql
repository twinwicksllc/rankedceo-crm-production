-- DRAFT, not applied. Records CRM columns that exist in production but in no migration,
-- so a fresh replay matches production. Idempotent: a no-op where the column exists.
-- Types and defaults read from information_schema on wcednzaxmxwfiijzmjmx, 2026-12-04.

ALTER TABLE public.accounts
  ADD COLUMN IF NOT EXISTS is_pool_account boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS onboarding_data jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS platform_type text DEFAULT 'CRM',
  ADD COLUMN IF NOT EXISTS stripe_subscription_id varchar;

ALTER TABLE public.industry_leads
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS problem_description jsonb DEFAULT '{}'::jsonb;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS base_commission_rate numeric,
  ADD COLUMN IF NOT EXISTS title text;
