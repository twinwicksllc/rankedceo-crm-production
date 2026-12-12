import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  ensureClientReviewToken,
  REVIEW_TOKEN_ERROR,
} from "./_review-token";
import { isReviewToken } from "@/lib/waas/portal-url";

// ---------------------------------------------------------------------------
// A tiny in-memory stand-in for the one table the function touches.
// ---------------------------------------------------------------------------

type Row = { tenant_id: string; client_review_token: string | null };
type PgErr = { code?: string; message: string; hint?: string } | null;

interface Fake {
  rows: Row[];
  readError?: PgErr;
  updateError?: PgErr;
  insertError?: PgErr;
  /** Swallow writes without error (e.g. RLS or a trigger eats them). */
  dropWrites?: boolean;
  /** Runs once, after the first read and before the write. */
  beforeWrite?: (rows: Row[]) => void;
  calls: string[];
}

function fakeClient(f: Fake): SupabaseClient {
  let first = true;
  const from = () => {
    let op: "select" | "update" | "insert" = "select";
    let payload: Record<string, unknown> = {};
    const filters: Array<[string, unknown]> = [];
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Record<string, unknown>) => ((op = "update"), (payload = p), q),
      insert: (p: Record<string, unknown>) => ((op = "insert"), (payload = p), q),
      eq: (c: string, v: unknown) => (filters.push([c, v]), q),
      or: (expr: string) => (filters.push(["or", expr]), q),
      maybeSingle: async () => {
        f.calls.push("read");
        if (f.readError) return { data: null, error: f.readError };
        const row = f.rows.find((r) => r.tenant_id === filters[0][1]) ?? null;
        if (first) {
          first = false;
          f.beforeWrite?.(f.rows);
        }
        return { data: row ? { ...row } : null, error: null };
      },
      then: (resolve: (v: { error: PgErr }) => unknown) => {
        f.calls.push(op);
        if (op === "update") {
          if (f.updateError) return resolve({ error: f.updateError });
          if (!f.dropWrites) {
            const row = f.rows.find((r) => r.tenant_id === filters[0][1]);
            // honour ".or(client_review_token.is.null,client_review_token.eq.)":
            // only a NULL or empty-string token may be filled
            const orExpr = filters.find(([c]) => c === "or")?.[1];
            assert.equal(
              orExpr,
              "client_review_token.is.null,client_review_token.eq.",
              "update must match NULL and empty-string tokens only",
            );
            if (
              row &&
              (row.client_review_token === null || row.client_review_token === "")
            )
              row.client_review_token = payload.client_review_token as string;
          }
          return resolve({ error: null });
        }
        if (op === "insert") {
          if (f.insertError) return resolve({ error: f.insertError });
          if (!f.dropWrites)
            f.rows.push({
              tenant_id: payload.tenant_id as string,
              client_review_token: payload.client_review_token as string,
            });
          return resolve({ error: null });
        }
        return resolve({ error: null });
      },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const T = "6d3d4324-5ac7-4506-9bf9-f8ca4774b117";
async function quietAsync<R>(fn: () => Promise<R>): Promise<R> {
  const orig = console.error;
  console.error = () => undefined;
  try {
    return await fn();
  } finally {
    console.error = orig;
  }
}

// ---------------------------------------------------------------------------
// Behaviour
// ---------------------------------------------------------------------------

test("returns an existing token unchanged and writes nothing", async () => {
  const f: Fake = { rows: [{ tenant_id: T, client_review_token: "abc123existing" }], calls: [] };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.deepEqual(r, { success: true, data: "abc123existing" });
  assert.deepEqual(f.calls, ["read"]);
});

test("an existing legacy-shaped token is not rotated", async () => {
  const legacy = "qa00000000000000000000000000test"; // not 32 hex, still valid
  const f: Fake = { rows: [{ tenant_id: T, client_review_token: legacy }], calls: [] };
  assert.equal((await ensureClientReviewToken(T, fakeClient(f))).data, legacy);
});

test("config row without a token: stores a 32-hex token and reads it back", async () => {
  const f: Fake = { rows: [{ tenant_id: T, client_review_token: null }], calls: [] };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.equal(r.success, true);
  assert.ok(isReviewToken(r.data ?? ""), "token is 32 hex");
  assert.equal(f.rows[0].client_review_token, r.data);
  assert.deepEqual(f.calls, ["read", "update", "read"]);
});

test("config row with an EMPTY-STRING token: stores a token and reads it back", async () => {
  const f: Fake = { rows: [{ tenant_id: T, client_review_token: "" }], calls: [] };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.equal(r.success, true);
  assert.ok(isReviewToken(r.data ?? ""), "token is 32 hex");
  assert.equal(f.rows[0].client_review_token, r.data);
  assert.deepEqual(f.calls, ["read", "update", "read"]);
});

test("empty-string token: a concurrent real token is not overwritten", async () => {
  const winner = "ffffffffffffffffffffffffffffffff";
  const f: Fake = {
    rows: [{ tenant_id: T, client_review_token: "" }],
    calls: [],
    beforeWrite: (rows) => {
      rows[0].client_review_token = winner;
    },
  };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.deepEqual(r, { success: true, data: winner });
  assert.equal(f.rows[0].client_review_token, winner);
});

test("no config row: creates one with the token and reads it back", async () => {
  const f: Fake = { rows: [], calls: [] };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.equal(r.success, true);
  assert.ok(isReviewToken(r.data ?? ""));
  assert.equal(f.rows.length, 1);
  assert.deepEqual(f.calls, ["read", "insert", "read"]);
});

test("is idempotent: a second call returns the same token", async () => {
  const f: Fake = { rows: [], calls: [] };
  const c = fakeClient(f);
  const a = await ensureClientReviewToken(T, c);
  const b = await ensureClientReviewToken(T, c);
  assert.equal(a.data, b.data);
  assert.equal(f.rows.length, 1);
});

test("a concurrent writer wins: its token is returned, not overwritten", async () => {
  const f: Fake = {
    rows: [{ tenant_id: T, client_review_token: null }],
    calls: [],
    beforeWrite: (rows) => {
      rows[0].client_review_token = "winner0000000000000000000000000";
    },
  };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.equal(r.data, "winner0000000000000000000000000");
  assert.equal(f.rows[0].client_review_token, "winner0000000000000000000000000");
});

test("a concurrent insert (23505) is read back instead of failing", async () => {
  const f: Fake = {
    rows: [],
    calls: [],
    insertError: { code: "23505", message: "duplicate key" },
    beforeWrite: (rows) => {
      rows.push({ tenant_id: T, client_review_token: "winner0000000000000000000000000" });
    },
  };
  const r = await ensureClientReviewToken(T, fakeClient(f));
  assert.equal(r.data, "winner0000000000000000000000000");
});

// ---------------------------------------------------------------------------
// Failures never fall back to the tenant ID
// ---------------------------------------------------------------------------

for (const [name, f] of [
  ["read error", { rows: [], calls: [], readError: { code: "XX000", message: "boom" } }],
  [
    "foreign-key violation on insert (the original wrong-database bug)",
    { rows: [], calls: [], insertError: { code: "23503", message: "tenant_site_config_tenant_id_fkey" } },
  ],
  [
    "update error",
    { rows: [{ tenant_id: T, client_review_token: null }], calls: [], updateError: { message: "nope" } },
  ],
  ["write silently dropped (read-back finds no token)", { rows: [{ tenant_id: T, client_review_token: null }], calls: [], dropWrites: true }],
  ["insert silently dropped", { rows: [], calls: [], dropWrites: true }],
] as Array<[string, Fake]>) {
  test(`failure: ${name} returns success:false and never the tenant ID`, async () => {
    const r = await quietAsync(() => ensureClientReviewToken(T, fakeClient(f)));
    assert.equal(r.success, false);
    assert.equal(r.error, REVIEW_TOKEN_ERROR);
    assert.equal(r.data, undefined);
  });
}

test("a thrown client error is a failure, not a tenant-ID fallback", async () => {
  const exploding = {
    from: () => {
      throw new Error("network down");
    },
  } as unknown as SupabaseClient;
  const r = await quietAsync(() => ensureClientReviewToken(T, exploding));
  assert.deepEqual(r, { success: false, error: REVIEW_TOKEN_ERROR });
});

// ---------------------------------------------------------------------------
// The hole: it must not be a publicly invocable server action
// ---------------------------------------------------------------------------

const ROOT = process.cwd();
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".next" || name.startsWith(".")) continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}
const SOURCES = [...walk(join(ROOT, "lib")), ...walk(join(ROOT, "app"))];

test("no 'use server' file exports ensureClientReviewToken", () => {
  for (const file of SOURCES) {
    const src = readFileSync(file, "utf8");
    if (!/^\s*["']use server["']/m.test(src.split("\n").slice(0, 5).join("\n"))) continue;
    assert.doesNotMatch(
      src,
      /export\s+(async\s+)?(function|const)\s+ensureClientReviewToken|export\s*\{[^}]*ensureClientReviewToken/,
      `${file} exports ensureClientReviewToken from a 'use server' file`,
    );
  }
});

test("the minting module is not a 'use server' file and the barrel does not re-export it", () => {
  const mod = readFileSync(join(ROOT, "lib/waas/actions/admin/_review-token.ts"), "utf8");
  assert.doesNotMatch(mod, /^\s*["']use server["'];?\s*$/m);
  const barrel = readFileSync(join(ROOT, "lib/waas/actions/admin/index.ts"), "utf8");
  assert.doesNotMatch(barrel, /_review-token|ensureClientReviewToken/);
  const cr = readFileSync(join(ROOT, "lib/waas/actions/admin/client-review.ts"), "utf8");
  assert.doesNotMatch(cr, /export\s+(async\s+)?function\s+ensureClientReviewToken/);
});

test("the legitimate server-side callers import it from the internal module", () => {
  const callers = [
    "lib/waas/actions/onboarding/steps-final.ts",
    "app/api/audit/[auditId]/create-tenant/route.ts",
    "lib/waas/actions/admin/lifecycle.ts",
    "app/admin/dashboard/[tenantId]/page.tsx",
  ];
  for (const f of callers) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.match(src, /ensureClientReviewToken/, `${f} no longer references it`);
    assert.match(
      src,
      /import\s*\{[^}]*ensureClientReviewToken[^}]*\}\s*from\s*"(@\/lib\/waas\/actions\/admin\/_review-token|\.\/_review-token)"/,
      `${f} does not import ensureClientReviewToken from _review-token`,
    );
  }
});

// ---------------------------------------------------------------------------
// Submit order and no tenant-ID links
// ---------------------------------------------------------------------------

test("onboarding submit creates the token before marking the tenant complete", () => {
  const src = readFileSync(join(ROOT, "lib/waas/actions/onboarding/steps-final.ts"), "utf8");
  const tokenAt = src.indexOf("await ensureClientReviewToken(tenantId)");
  const completeAt = src.indexOf("onboarding_completed: true");
  assert.ok(tokenAt !== -1 && completeAt !== -1);
  assert.ok(tokenAt < completeAt, "token must be created before onboarding_completed is set");
});

test("no caller builds a link from the tenant ID when the token is missing", () => {
  const lifecycle = readFileSync(join(ROOT, "lib/waas/actions/admin/lifecycle.ts"), "utf8");
  assert.doesNotMatch(lifecycle, /tokenResult\.data \?\? tenantId/);
  const steps = readFileSync(join(ROOT, "lib/waas/actions/onboarding/steps-final.ts"), "utf8");
  assert.doesNotMatch(steps, /tokenResult\.data \?\? tenantId/);
});
