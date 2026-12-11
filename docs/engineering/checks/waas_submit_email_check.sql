-- WaaS submit confirmation email: failure signal (read-only).
-- Run in the WaaS Supabase project (klgvdvryewykzlumbkei).

-- 1. Submit emails that failed in the last 7 days (e.g. SendGrid sender not verified).
select created_at, tenant_id, recipient_email, provider, error_message
from notification_log
where notification_type = 'onboarding_submitted'
  and status = 'failed'
  and created_at > now() - interval '7 days'
order by created_at desc;

-- 2. Tenants that submitted in the last 7 days with NO sent submit email.
select t.id, t.slug, t.onboarding_completed_at, t.submitted_by_email
from tenants t
where t.deleted_at is null
  and t.onboarding_completed
  and t.onboarding_completed_at > now() - interval '7 days'
  and not exists (
    select 1 from notification_log n
    where n.tenant_id = t.id
      and n.notification_type = 'onboarding_submitted'
      and n.status = 'sent'
      and n.provider = 'sendgrid'
  )
order by t.onboarding_completed_at desc;

-- 3. Acceptance: one sent row per submitted tenant, provider sendgrid.
select provider, status, count(*) from notification_log
where notification_type = 'onboarding_submitted' group by 1, 2;
