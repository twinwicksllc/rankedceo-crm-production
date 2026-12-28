// =============================================================================
// RankedCEO WaaS - capture_audit_lead RPC helper
//
// Isolated from supabase.ts so it can be unit-tested with a mocked client
// without pulling in @supabase/supabase-js or server-only modules.
// =============================================================================

export interface CaptureAuditLeadInput {
  email: string;
  audit_id: string;
  name: string | null;
  phone: string | null;
  company: string | null;
  target_url: string | null;
  industry: string | null;
  location: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  referrer_url: string | null;
  optimization_requested?: boolean;
}

export interface CaptureAuditLeadResult {
  leadId: string | null;
  error: string | null;
}

export interface RpcErrorLike {
  message: string;
  code?: string | null;
  details?: string | null;
  hint?: string | null;
}

export interface RpcClientLike {
  rpc(
    fn: string,
    params?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: RpcErrorLike | null }>;
}

/**
 * Formats a PostgREST/Postgres RPC error with code, message, details, and hint
 * for server-side logging (never returned directly to browser clients).
 */
export function formatRpcError(error: RpcErrorLike): string {
  const parts: string[] = [];
  if (error.code) parts.push(`[${error.code}]`);
  parts.push(error.message);
  if (error.details) parts.push(`details: ${error.details}`);
  if (error.hint) parts.push(`hint: ${error.hint}`);
  return parts.join(" ");
}

function isMissingRpcSignatureError(error: RpcErrorLike): boolean {
  return (
    error.code === "PGRST202" ||
    /Could not find the function.*capture_audit_lead/i.test(error.message)
  );
}

export interface TenantBrandConfigAuthInput {
  /** Email of the authenticated Supabase session user (never a share token or form body email). */
  sessionUserEmail: string | null | undefined;
  /** Pre-capture `audits.requestor_email` (read before capture_audit_lead can backfill NULL). */
  auditRequestorEmail: string | null | undefined;
  /** Linked tenant's `tenants.submitted_by_email`, when a tenant exists. */
  tenantSubmittedByEmail?: string | null | undefined;
}

/**
 * Authorizes updating a linked tenant's `brand_config` during lead capture.
 *
 * Requires an authenticated session whose email matches either the audit's
 * pre-existing `requestor_email` or the linked tenant's `submitted_by_email`.
 * Share tokens (`?token=`) and unauthenticated form-body emails are never
 * accepted: a shared report link authorizes lead capture and audit-lead
 * linking, not overwriting another tenant's contact settings.
 */
export function canUpdateTenantBrandConfig(
  input: TenantBrandConfigAuthInput,
): boolean {
  const sessionEmail = (input.sessionUserEmail ?? "").trim().toLowerCase();
  if (!sessionEmail) return false;

  const auditEmail = (input.auditRequestorEmail ?? "").trim().toLowerCase();
  if (auditEmail !== "" && sessionEmail === auditEmail) {
    return true;
  }

  const tenantEmail = (input.tenantSubmittedByEmail ?? "").trim().toLowerCase();
  if (tenantEmail !== "" && sessionEmail === tenantEmail) {
    return true;
  }

  return false;
}

/**
 * Invokes the `capture_audit_lead` RPC through the provided service-role client.
 *
 * Calls the 13-argument signature introduced in migration 025 (including
 * `p_optimization_requested`). If PostgREST returns PGRST202 because live
 * production still only has the 12-argument signature from migration 003
 * (manual migration drift), retries once with the 12-argument payload and logs
 * a warning so lead capture keeps working until the migration is applied.
 * When `optimization_requested` is true on the fallback path, logs an error
 * with recovery context (audit id, email, lead id) because the legacy 12-arg
 * schema cannot persist that flag.
 */
export async function executeCaptureAuditLead(
  client: RpcClientLike,
  input: CaptureAuditLeadInput,
): Promise<CaptureAuditLeadResult> {
  const baseParams: Record<string, unknown> = {
    p_email: input.email,
    p_audit_id: input.audit_id,
    p_name: input.name,
    p_phone: input.phone,
    p_company: input.company,
    p_target_url: input.target_url,
    p_industry: input.industry,
    p_location: input.location,
    p_utm_source: input.utm_source,
    p_utm_medium: input.utm_medium,
    p_utm_campaign: input.utm_campaign,
    p_referrer_url: input.referrer_url,
  };

  try {
    const { data, error } = await client.rpc("capture_audit_lead", {
      ...baseParams,
      p_optimization_requested: input.optimization_requested ?? false,
    });

    if (!error) {
      return { leadId: data as string, error: null };
    }

    if (isMissingRpcSignatureError(error)) {
      console.warn(
        "[WaaS] capture_audit_lead 13-arg RPC not found (schema drift — apply migration 039_ensure_capture_audit_lead_rpc.sql); retrying 12-arg signature:",
        formatRpcError(error),
      );
      const fallback = await client.rpc("capture_audit_lead", baseParams);
      if (!fallback.error) {
        const leadId = fallback.data as string;
        if (input.optimization_requested) {
          console.error(
            `[WaaS] optimization_requested dropped by legacy-schema fallback — apply migration 039 and re-check this lead (audit_id=${input.audit_id}, email=${input.email}, lead_id=${leadId})`,
            {
              audit_id: input.audit_id,
              email: input.email,
              lead_id: leadId,
            },
          );
        }
        return { leadId, error: null };
      }
      return { leadId: null, error: formatRpcError(fallback.error) };
    }

    return { leadId: null, error: formatRpcError(error) };
  } catch (err) {
    return { leadId: null, error: String(err) };
  }
}
