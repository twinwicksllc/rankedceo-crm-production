import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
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

function quietWarn<R>(fn: () => Promise<R>): Promise<{ result: R; warnings: string[] }> {
  const warnings: string[] = [];
  const origWarn = console.warn;
  console.warn = (...args: unknown[]) => void warnings.push(args.map(String).join(" "));
  return fn()
    .then((result) => ({ result, warnings }))
    .finally(() => {
      console.warn = origWarn;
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

  it("falls back to the 12-arg RPC signature on PGRST202 schema drift", async () => {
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

    const { result, warnings } = await quietWarn(() =>
      executeCaptureAuditLead(client, BASE_INPUT),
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

    const { result } = await quietWarn(() =>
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
