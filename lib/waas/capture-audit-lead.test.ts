import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  canUpdateTenantBrandConfig,
  executeCaptureAuditLead,
  formatRpcError,
  type CaptureAuditLeadInput,
  type RpcClientLike,
} from "./capture-audit-lead";

const BASE_INPUT: CaptureAuditLeadInput = {
  email: "jane@example.com",
  audit_id: "11111111-1111-4111-8111-111111111111",
  name: "Jane Doe",
  phone: "(555) 123-4567",
  company: "Acme Plumbing Co.",
  target_url: "acmeplumbing.com",
  industry: null,
  location: null,
  utm_source: null,
  utm_medium: null,
  utm_campaign: null,
  referrer_url: null,
};

function formatConsoleArg(arg: unknown): string {
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function captureConsole<R>(
  fn: () => Promise<R>,
): Promise<{ result: R; warnings: string[]; errors: string[] }> {
  const warnings: string[] = [];
  const errors: string[] = [];
  const origWarn = console.warn;
  const origError = console.error;
  console.warn = (...args: unknown[]) =>
    void warnings.push(args.map(formatConsoleArg).join(" "));
  console.error = (...args: unknown[]) =>
    void errors.push(args.map(formatConsoleArg).join(" "));
  return fn()
    .then((result) => ({ result, warnings, errors }))
    .finally(() => {
      console.warn = origWarn;
      console.error = origError;
    });
}

describe("executeCaptureAuditLead", () => {
  it("calls capture_audit_lead RPC with all 13 arguments and defaults p_optimization_requested to false", async () => {
    const calls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
    const client: RpcClientLike = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        return { data: "22222222-2222-4222-8222-222222222222", error: null };
      },
    };

    const res = await executeCaptureAuditLead(client, BASE_INPUT);

    assert.deepEqual(res, {
      leadId: "22222222-2222-4222-8222-222222222222",
      error: null,
    });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].fn, "capture_audit_lead");
    assert.deepEqual(calls[0].params, {
      p_email: "jane@example.com",
      p_audit_id: "11111111-1111-4111-8111-111111111111",
      p_name: "Jane Doe",
      p_phone: "(555) 123-4567",
      p_company: "Acme Plumbing Co.",
      p_target_url: "acmeplumbing.com",
      p_industry: null,
      p_location: null,
      p_utm_source: null,
      p_utm_medium: null,
      p_utm_campaign: null,
      p_referrer_url: null,
      p_optimization_requested: false,
    });
  });

  it("forwards p_optimization_requested: true when explicitly requested", async () => {
    let sentParams: Record<string, unknown> | undefined;
    const client: RpcClientLike = {
      async rpc(_fn, params) {
        sentParams = params;
        return { data: "lead-opt-1", error: null };
      },
    };

    const res = await executeCaptureAuditLead(client, {
      ...BASE_INPUT,
      optimization_requested: true,
    });

    assert.equal(res.leadId, "lead-opt-1");
    assert.equal(res.error, null);
    assert.equal(sentParams?.p_optimization_requested, true);
  });

  it("falls back to the 12-arg RPC signature on PGRST202 schema drift without error log when optimization_requested is false", async () => {
    const calls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
    const client: RpcClientLike = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        if (params && "p_optimization_requested" in params) {
          return {
            data: null,
            error: {
              code: "PGRST202",
              message:
                "Could not find the function public.capture_audit_lead(p_audit_id, p_company, p_email, p_industry, p_location, p_name, p_optimization_requested, p_phone, p_referrer_url, p_target_url, p_utm_campaign, p_utm_medium, p_utm_source) in the schema cache",
              hint: "Perhaps you meant to call the function public.capture_audit_lead",
            },
          };
        }
        return { data: "33333333-3333-4333-8333-333333333333", error: null };
      },
    };

    const { result, warnings, errors } = await captureConsole(() =>
      executeCaptureAuditLead(client, {
        ...BASE_INPUT,
        optimization_requested: false,
      }),
    );

    assert.deepEqual(result, {
      leadId: "33333333-3333-4333-8333-333333333333",
      error: null,
    });
    assert.equal(calls.length, 2);
    assert.equal(Object.keys(calls[0].params ?? {}).length, 13);
    assert.equal(Object.keys(calls[1].params ?? {}).length, 12);
    assert.equal("p_optimization_requested" in (calls[1].params ?? {}), false);
    assert.ok(warnings.some((w) => /039_ensure_capture_audit_lead_rpc/.test(w)));
    assert.equal(errors.length, 0);
  });

  it("logs an ERROR with recovery context on PGRST202 fallback when optimization_requested is true while still succeeding", async () => {
    const calls: Array<{ fn: string; params?: Record<string, unknown> }> = [];
    const client: RpcClientLike = {
      async rpc(fn, params) {
        calls.push({ fn, params });
        if (params && "p_optimization_requested" in params) {
          return {
            data: null,
            error: {
              code: "PGRST202",
              message:
                "Could not find the function public.capture_audit_lead(..., p_optimization_requested, ...) in the schema cache",
            },
          };
        }
        return { data: "44444444-4444-4444-8444-444444444444", error: null };
      },
    };

    const { result, warnings, errors } = await captureConsole(() =>
      executeCaptureAuditLead(client, {
        ...BASE_INPUT,
        optimization_requested: true,
      }),
    );

    assert.deepEqual(result, {
      leadId: "44444444-4444-4444-8444-444444444444",
      error: null,
    });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].params?.p_optimization_requested, true);
    assert.equal("p_optimization_requested" in (calls[1].params ?? {}), false);
    assert.ok(warnings.some((w) => /039_ensure_capture_audit_lead_rpc/.test(w)));
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /optimization_requested dropped by legacy-schema fallback — apply migration 039 and re-check this lead/,
    );
    assert.match(errors[0], new RegExp(BASE_INPUT.audit_id));
    assert.match(errors[0], new RegExp(BASE_INPUT.email));
    assert.match(errors[0], /44444444-4444-4444-8444-444444444444/);
  });

  it("does not retry on permission/constraint errors and preserves Postgres diagnostics", async () => {
    let callCount = 0;
    const client: RpcClientLike = {
      async rpc() {
        callCount += 1;
        return {
          data: null,
          error: {
            code: "42501",
            message: "permission denied for function capture_audit_lead",
            details: "role service_role lacks EXECUTE",
            hint: "Apply migration 039",
          },
        };
      },
    };

    const res = await executeCaptureAuditLead(client, BASE_INPUT);

    assert.equal(callCount, 1);
    assert.equal(res.leadId, null);
    assert.match(res.error ?? "", /\[42501\]/);
    assert.match(res.error ?? "", /permission denied for function capture_audit_lead/);
    assert.match(res.error ?? "", /details: role service_role lacks EXECUTE/);
    assert.match(res.error ?? "", /hint: Apply migration 039/);
  });

  it("returns formatted error if both 13-arg and 12-arg RPC calls fail with PGRST202", async () => {
    let callCount = 0;
    const client: RpcClientLike = {
      async rpc() {
        callCount += 1;
        return {
          data: null,
          error: {
            code: "PGRST202",
            message: "Could not find the function public.capture_audit_lead in the schema cache",
          },
        };
      },
    };

    const { result } = await captureConsole(() =>
      executeCaptureAuditLead(client, BASE_INPUT),
    );

    assert.equal(callCount, 2);
    assert.equal(result.leadId, null);
    assert.match(result.error ?? "", /\[PGRST202\]/);
  });

  it("catches thrown exceptions and returns them as error strings", async () => {
    const client: RpcClientLike = {
      async rpc() {
        throw new Error("network unreachable");
      },
    };

    const res = await executeCaptureAuditLead(client, BASE_INPUT);
    assert.equal(res.leadId, null);
    assert.match(res.error ?? "", /network unreachable/);
  });

  it("formats minimal errors without undefined fields", () => {
    assert.equal(formatRpcError({ message: "boom" }), "boom");
    assert.equal(
      formatRpcError({ code: "42P10", message: "no unique constraint" }),
      "[42P10] no unique constraint",
    );
  });
});

describe("canUpdateTenantBrandConfig", () => {
  it("denies unauthenticated / token-only callers even when audit and tenant emails exist", () => {
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: null,
        auditRequestorEmail: "owner@acme.com",
        tenantSubmittedByEmail: "owner@acme.com",
      }),
      false,
    );
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: undefined,
        auditRequestorEmail: "owner@acme.com",
        tenantSubmittedByEmail: "owner@acme.com",
      }),
      false,
    );
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: "   ",
        auditRequestorEmail: "owner@acme.com",
        tenantSubmittedByEmail: "owner@acme.com",
      }),
      false,
    );
  });

  it("allows an authenticated session matching audit requestor_email (case-insensitive)", () => {
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: "  OWNER@Acme.com ",
        auditRequestorEmail: "owner@acme.com",
        tenantSubmittedByEmail: null,
      }),
      true,
    );
  });

  it("allows an authenticated session matching tenant submitted_by_email even when audit requestor_email is null", () => {
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: "owner@acme.com",
        auditRequestorEmail: null,
        tenantSubmittedByEmail: "Owner@Acme.com",
      }),
      true,
    );
  });

  it("denies an authenticated non-owner session and fails closed when neither owner email is set", () => {
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: "stranger@evil.com",
        auditRequestorEmail: "owner@acme.com",
        tenantSubmittedByEmail: "owner@acme.com",
      }),
      false,
    );
    assert.equal(
      canUpdateTenantBrandConfig({
        sessionUserEmail: "stranger@evil.com",
        auditRequestorEmail: null,
        tenantSubmittedByEmail: null,
      }),
      false,
    );
  });
});

describe("audit lead-save wiring invariants", () => {
  it("supabase.ts uses service-role client (getRawAdminClient) for captureAuditLead and updateAuditRecord", () => {
    const src = readFileSync(new URL("./supabase.ts", import.meta.url), "utf8");
    assert.match(
      src,
      /export async function captureAuditLead[\s\S]*?const client = getRawAdminClient\(\);\s*return await executeCaptureAuditLead\(client, input\);/,
    );
    assert.match(
      src,
      /export async function updateAuditRecord[\s\S]*?const client = getRawAdminClient\(\);/,
    );
    assert.match(
      src,
      /capture_audit_lead:\s*\{[\s\S]*?p_optimization_requested\?:\s*boolean;/,
    );
  });

  it("leads route handles updateAuditRecord failure non-fatally after lead capture", () => {
    const src = readFileSync(
      new URL("../../app/api/audit/leads/route.ts", import.meta.url),
      "utf8",
    );
    assert.match(
      src,
      /const linked = await updateAuditRecord\(String\(audit_id\),\s*\{\s*lead_id:\s*leadId,?\s*\}\);/,
    );
    assert.match(src, /if \(!linked\)\s*\{\s*console\.warn\(/);
  });

  it("leads route gates tenant brand_config update on authenticated session ownership, never share token presence", () => {
    const src = readFileSync(
      new URL("../../app/api/audit/leads/route.ts", import.meta.url),
      "utf8",
    );
    assert.match(src, /import \{ createClient \} from "@\/lib\/supabase\/server";/);
    assert.match(
      src,
      /import \{ canUpdateTenantBrandConfig \} from "@\/lib\/waas\/capture-audit-lead";/,
    );
    assert.doesNotMatch(src, /verifyAuditToken/);
    assert.match(
      src,
      /const authClient = await createClient\(\);\s*const \{\s*data: \{ user \},\s*\} = await authClient\.auth\.getUser\(\);/,
    );
    assert.match(
      src,
      /const callerOwnsAudit = canUpdateTenantBrandConfig\(\{\s*sessionUserEmail: user\?\.email,\s*auditRequestorEmail: preCaptureAudit\?\.requestor_email,\s*tenantSubmittedByEmail: tenant\?\.submitted_by_email,\s*\}\);/,
    );
    // Ensure preCaptureAudit is read before captureAuditLead so COALESCE cannot spoof ownership
    const preCapturePos = src.indexOf("let preCaptureAudit");
    const captureCallPos = src.indexOf("await captureAuditLead(");
    const updateAuditPos = src.indexOf("await updateAuditRecord(");
    const sessionCheckPos = src.indexOf("await authClient.auth.getUser()");
    assert.ok(preCapturePos > 0 && captureCallPos > preCapturePos);
    // Lead capture and audit record link run before session check so token-only visitors still succeed
    assert.ok(updateAuditPos > captureCallPos && sessionCheckPos > updateAuditPos);
  });

  it("ClaimFormCta forwards shareToken as token and logs server error details without changing UX copy", () => {
    const ctaSrc = readFileSync(
      new URL("../../components/audit/claim-form-cta.tsx", import.meta.url),
      "utf8",
    );
    const clientSrc = readFileSync(
      new URL("../../app/audit/[auditId]/client.tsx", import.meta.url),
      "utf8",
    );
    assert.match(ctaSrc, /shareToken\?:\s*string;/);
    assert.match(ctaSrc, /token:\s*shareToken/);
    assert.match(ctaSrc, /console\.error\("Claim form server error:"/);
    assert.match(ctaSrc, /Could not claim your spot\. Please try again\./);
    assert.match(clientSrc, /<ClaimFormCta[\s\S]*?shareToken=\{shareToken\}/);
  });

  it("EmailCaptureForm builds pdfUrl for both signed-in and ?token= visitors", () => {
    const src = readFileSync(
      new URL("../../components/audit/email-capture-form.tsx", import.meta.url),
      "utf8",
    );
    assert.match(
      src,
      /const pdfUrl = `\/api\/audit\/\$\{auditId\}\/pdf\$\{\s*shareToken \? `\?token=\$\{encodeURIComponent\(shareToken\)\}` : ""\s*\}`;/,
    );
    assert.match(src, /window\.open\(pdfUrl,\s*"_blank"\)/);
    assert.match(src, /token:\s*shareToken/);
  });

  it("migration 039 reconciles schema, drops 12-arg overload, and grants EXECUTE only to service_role", () => {
    const sql = readFileSync(
      new URL(
        "../../supabase/migrations/waas/039_ensure_capture_audit_lead_rpc.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const sqlWithoutComments = sql.replace(/--.*$/gm, "");
    assert.match(sqlWithoutComments, /ADD COLUMN IF NOT EXISTS optimization_requested BOOLEAN DEFAULT false/i);
    assert.match(sqlWithoutComments, /CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_email_audit/i);
    assert.match(sqlWithoutComments, /DROP FUNCTION IF EXISTS public\.capture_audit_lead\(/i);
    assert.match(sqlWithoutComments, /p_optimization_requested\s+BOOLEAN DEFAULT FALSE/i);
    assert.match(sqlWithoutComments, /REVOKE ALL ON FUNCTION public\.capture_audit_lead[\s\S]*?FROM PUBLIC, anon, authenticated/i);
    assert.match(sqlWithoutComments, /GRANT EXECUTE ON FUNCTION public\.capture_audit_lead[\s\S]*?TO service_role/i);
    assert.doesNotMatch(sqlWithoutComments, /GRANT EXECUTE[\s\S]*?TO\s+(anon|authenticated|PUBLIC)/i);
    assert.match(sqlWithoutComments, /NOTIFY pgrst,\s*'reload schema'/i);
  });
});
