-- WaaS submit confirmation email: acceptance and failure checks (read-only).
-- Run in the WaaS Supabase project (klgvdvryewykzlumbkei).
-- A clean run returns ZERO rows from checks 1, 2 and 3.

-- 1. VIOLATIONS: a tenant that submitted in the window and does not have
--    exactly one SendGrid-sent onboarding_submitted row.
--    problem = 'no_sendgrid_sent_row' (never emailed) or 'duplicate_sendgrid_sent_rows'.
select
  t.id as tenant_id,
  t.slug,
  t.onboarding_completed_at,
  t.submitted_by_email,
  count(n.id) as sendgrid_sent_rows,
  case when count(n.id) = 0 then 'no_sendgrid_sent_row'
       else 'duplicate_sendgrid_sent_rows' end as problem
from tenants t
left join notification_log n
  on  n.tenant_id = t.id
  and n.notification_type = 'onboarding_submitted'
  and n.status = 'sent'
  and n.provider = 'sendgrid'
where t.deleted_at is null
  and t.onboarding_completed
  and t.onboarding_completed_at > now() - interval '7 days'   -- adjust the window
group by t.id, t.slug, t.onboarding_completed_at, t.submitted_by_email
having count(n.id) <> 1
order by t.onboarding_completed_at desc;

-- 2. VIOLATIONS: submit emails that went through a provider other than SendGrid
--    or were only logged (no provider key). Expect zero.
select created_at, tenant_id, recipient_email, provider, status
from notification_log
where notification_type = 'onboarding_submitted'
  and status = 'sent'
  and provider <> 'sendgrid'
order by created_at desc;

-- 3. VIOLATIONS: claims that never finished (a dead send). A claim older than
--    10 minutes is released automatically on the next attempt; this lists any
--    still sitting there. Expect zero.
select created_at, tenant_id, dedup_key
from notification_log
where notification_type = 'onboarding_submitted'
  and status = 'claimed'
  and created_at < now() - interval '10 minutes'
order by created_at desc;

-- 4. INFO: failed sends in the window (e.g. SendGrid sender not verified).
select created_at, tenant_id, recipient_email, provider, error_message
from notification_log
where notification_type = 'onboarding_submitted'
  and status = 'failed'
  and created_at > now() - interval '7 days'
order by created_at desc;
