-- =============================================================================
-- 039_ensure_capture_audit_lead_rpc.sql
-- Project: rankedceo-waas (apply by hand in the WaaS Supabase SQL Editor).
-- Idempotent: safe to run multiple times.
--
-- Why:
--   1. Migration 025 added `leads.optimization_requested` and replaced the
--      12-argument `capture_audit_lead(...)` (from 003) with a 13-argument
--      signature. Because WaaS migrations are applied manually, if 025 was not
--      applied (or 000_waas_complete_idempotent was re-run), PostgREST rejects
--      13-arg RPC calls with PGRST202.
--   2. Migration 025 also ended with `GRANT EXECUTE ... TO anon, authenticated`
--      without an explicit `service_role` grant. Running 025 directly after
--      031_harden_function_grants.sql would undo 031's security hardening.
--   3. `capture_audit_lead` relies on the partial unique index
--      `idx_leads_email_audit` for `ON CONFLICT (email, audit_id) WHERE audit_id IS NOT NULL`.
--
-- This migration reconciles the schema, function signature, and 031-compliant
-- grants (service_role only; PUBLIC/anon/authenticated revoked) and triggers a
-- PostgREST schema-cache reload.
-- =============================================================================

BEGIN;

-- 1. Ensure `optimization_requested` column exists on `leads`
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS optimization_requested BOOLEAN DEFAULT false;

-- 2. Ensure the partial unique index required by ON CONFLICT exists
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_email_audit
  ON public.leads (email, audit_id)
  WHERE audit_id IS NOT NULL;

-- 3. Remove legacy 12-argument overload so only one signature exists
DROP FUNCTION IF EXISTS public.capture_audit_lead(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT
);

-- 4. Install/update the canonical 13-argument SECURITY DEFINER RPC
CREATE OR REPLACE FUNCTION public.capture_audit_lead(
  p_email                   TEXT,
  p_audit_id                UUID,
  p_name                    TEXT    DEFAULT NULL,
  p_phone                   TEXT    DEFAULT NULL,
  p_company                 TEXT    DEFAULT NULL,
  p_target_url              TEXT    DEFAULT NULL,
  p_industry                TEXT    DEFAULT NULL,
  p_location                TEXT    DEFAULT NULL,
  p_utm_source              TEXT    DEFAULT NULL,
  p_utm_medium              TEXT    DEFAULT NULL,
  p_utm_campaign            TEXT    DEFAULT NULL,
  p_referrer_url            TEXT    DEFAULT NULL,
  p_optimization_requested  BOOLEAN DEFAULT FALSE
)
RETURNS UUID
SECURITY DEFINER
SET search_path = public
LANGUAGE plpgsql
AS $$
DECLARE
  v_lead_id UUID;
BEGIN
  IF p_email IS NULL OR length(trim(p_email)) = 0 THEN
    RAISE EXCEPTION 'email is required';
  END IF;

  INSERT INTO leads (
    email, audit_id, name, phone, company,
    target_url, industry, location, source,
    utm_source, utm_medium, utm_campaign, referrer_url,
    report_emailed, status, optimization_requested
  )
  VALUES (
    lower(trim(p_email)),
    p_audit_id,
    p_name,
    p_phone,
    p_company,
    p_target_url,
    p_industry,
    p_location,
    'email_capture',
    p_utm_source,
    p_utm_medium,
    p_utm_campaign,
    p_referrer_url,
    false,
    'new',
    COALESCE(p_optimization_requested, false)
  )
  ON CONFLICT (email, audit_id) WHERE audit_id IS NOT NULL
  DO UPDATE SET
    name                    = COALESCE(EXCLUDED.name, leads.name),
    phone                   = COALESCE(EXCLUDED.phone, leads.phone),
    company                 = COALESCE(EXCLUDED.company, leads.company),
    optimization_requested  = COALESCE(EXCLUDED.optimization_requested, false)
                              OR COALESCE(leads.optimization_requested, false),
    updated_at              = NOW()
  RETURNING id INTO v_lead_id;

  IF p_audit_id IS NOT NULL THEN
    UPDATE audits
    SET
      requestor_email   = COALESCE(requestor_email, lower(trim(p_email))),
      requestor_name    = COALESCE(requestor_name, p_name),
      requestor_phone   = COALESCE(requestor_phone, p_phone),
      requestor_company = COALESCE(requestor_company, p_company),
      updated_at        = NOW()
    WHERE id = p_audit_id;
  END IF;

  RETURN v_lead_id;
END;
$$;

-- 5. Preserve 031_harden_function_grants.sql posture: service_role only
REVOKE ALL ON FUNCTION public.capture_audit_lead(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.capture_audit_lead(
  TEXT, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, BOOLEAN
) TO service_role;

-- 6. Reload PostgREST schema cache immediately on commit
NOTIFY pgrst, 'reload schema';

COMMIT;
