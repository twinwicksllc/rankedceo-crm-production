-- 036_apply_variant_layout.sql
-- Project: rankedceo-waas (klgvdvryewykzlumbkei). Apply by hand (SQL editor), on QA first.
-- Idempotent: CREATE OR REPLACE, safe to run twice. Creates one function; changes no table and no data.
--
-- Why: a client layout change (reorder, show/hide, add, duplicate, remove; B4+B3 plan, PR 3)
-- must write three things together or not at all:
--   1. the variant's new sections_json,
--   2. a version snapshot of the layout as it was BEFORE the change (so it can be restored), and
--   3. a history event (client_variant_edit_events).
-- Today's content edits do these as separate writes and the history insert can fail silently;
-- layout changes are bigger, so they use this one function, which runs as a single transaction.
--
-- The caller (lib/waas/actions/client-edit/layout.ts, server action applyLayoutChange) has already
-- validated the layout in code and checked the review-token permission. The function adds the
-- concurrency guard: the row is locked, and the write only happens if updated_at still equals
-- the value the caller read (otherwise it returns 'conflict' and writes nothing).
--
-- Only the service role may call it. Anon and authenticated get no access.
--
-- Rollback: DROP FUNCTION IF EXISTS public.apply_variant_layout(uuid, int, timestamptz, jsonb, timestamptz, text, text, text, text);

CREATE OR REPLACE FUNCTION public.apply_variant_layout(
  p_tenant_id           uuid,
  p_variant_index       int,
  p_expected_updated_at timestamptz,
  p_new_sections        jsonb,
  p_new_updated_at      timestamptz,
  p_summary             text,
  p_old_value           text,
  p_new_value           text,
  p_token_hash          text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_id       uuid;
  v_sections jsonb;
  v_updated  timestamptz;
  v_template text;
BEGIN
  IF p_new_sections IS NULL OR jsonb_typeof(p_new_sections) <> 'array' THEN
    RAISE EXCEPTION 'p_new_sections must be a JSON array';
  END IF;

  SELECT id, sections_json, updated_at, template_slug
    INTO v_id, v_sections, v_updated, v_template
    FROM public.tenant_site_variants
   WHERE tenant_id = p_tenant_id
     AND variant_index = p_variant_index
   FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF v_updated IS DISTINCT FROM p_expected_updated_at THEN
    RETURN jsonb_build_object('status', 'conflict');
  END IF;

  -- 1. version snapshot of the layout before this change
  INSERT INTO public.tenant_site_versions (
    tenant_id, change_source, summary, template_slug, snapshot_json
  )
  VALUES (
    p_tenant_id,
    'client_layout_change',
    left(coalesce(p_summary, 'layout change'), 500),
    v_template,
    jsonb_build_object(
      'type', 'site_variant_snapshot',
      'tenant_id', p_tenant_id,
      'variant_index', p_variant_index,
      'template_slug', v_template,
      'sections_json', v_sections
    )
  );

  -- 2. history event
  INSERT INTO public.client_variant_edit_events (
    tenant_id, variant_id, variant_index, field_path, old_value, new_value,
    edit_type, source, review_token_hash
  )
  VALUES (
    p_tenant_id, v_id, p_variant_index, 'layout', p_old_value, p_new_value,
    'config_change', 'client', p_token_hash
  );

  -- 3. the new layout
  UPDATE public.tenant_site_variants
     SET sections_json         = p_new_sections,
         client_last_edited_at = p_new_updated_at,
         client_edit_count     = coalesce(client_edit_count, 0) + 1,
         updated_at            = p_new_updated_at
   WHERE id = v_id;

  RETURN jsonb_build_object('status', 'ok');
END;
$$;

REVOKE ALL ON FUNCTION public.apply_variant_layout(uuid, int, timestamptz, jsonb, timestamptz, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_variant_layout(uuid, int, timestamptz, jsonb, timestamptz, text, text, text, text)
  TO service_role;
