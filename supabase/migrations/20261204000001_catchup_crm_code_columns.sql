-- Approved by Tom 2026-12-04 (the CRM is still developing and no campaigns exist, so DEC-0030's caution no longer holds back these columns). Adds columns the CRM code writes but
-- the live tables lack. All new columns are nullable (or have defaults) and the original
-- NOT NULL / CHECK / UNIQUE / FK constraints are left out on purpose so this cannot fail on
-- existing rows; add constraints deliberately once the data model is chosen.
-- Idempotent: ADD COLUMN IF NOT EXISTS.

ALTER TABLE public.activities
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'completed',
  ADD COLUMN IF NOT EXISTS due_date timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.campaigns
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS subject text,
  ADD COLUMN IF NOT EXISTS body text,
  ADD COLUMN IF NOT EXISTS created_by uuid;

ALTER TABLE public.email_templates
  ADD COLUMN IF NOT EXISTS body text,
  ADD COLUMN IF NOT EXISTS created_by uuid;

ALTER TABLE public.campaign_emails
  ADD COLUMN IF NOT EXISTS body text;

ALTER TABLE public.forms
  ADD COLUMN IF NOT EXISTS description text,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS public_url text,
  ADD COLUMN IF NOT EXISTS thank_you_message text DEFAULT 'Thank you for your submission!',
  ADD COLUMN IF NOT EXISTS submit_button_text text DEFAULT 'Submit',
  ADD COLUMN IF NOT EXISTS submit_button_color text DEFAULT '#3b82f6',
  ADD COLUMN IF NOT EXISTS background_color text DEFAULT '#ffffff',
  ADD COLUMN IF NOT EXISTS allow_multiple_submissions boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS collect_email boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS send_notification_email boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS notification_emails text[];

ALTER TABLE public.form_fields
  ADD COLUMN IF NOT EXISTS field_label text,
  ADD COLUMN IF NOT EXISTS field_key text;

ALTER TABLE public.form_submissions
  ADD COLUMN IF NOT EXISTS submission_data jsonb,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz DEFAULT now();

ALTER TABLE public.agent_conversations
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

-- Calendar routing is NOT here: apply supabase/migrations/20260702000000_add_calendar_provider_routing.sql as is.
