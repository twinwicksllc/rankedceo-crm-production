import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ADMIN_REQUIRED_ERROR,
  adminGuard,
  isCurrentUserPlatformAdmin,
  type AdminGuardDeps,
} from "./_guard";

const DIR = join(process.cwd(), "lib/waas/actions/admin");
const read = (f: string) => readFileSync(join(DIR, f), "utf8");

function deps(
  user: { id: string; email?: string } | null,
  admin: boolean,
): AdminGuardDeps {
  return {
    getSession: async () => ({ client: {} as never, user }),
    isAdmin: async () => admin,
  };
}

// --- guard behaviour -------------------------------------------------------

test("adminGuard: signed-out caller is denied", async () => {
  assert.deepEqual(await adminGuard(deps(null, true)), {
    success: false,
    error: ADMIN_REQUIRED_ERROR,
  });
});

test("adminGuard: signed-in non-admin is denied", async () => {
  assert.deepEqual(await adminGuard(deps({ id: "u1" }, false)), {
    success: false,
    error: ADMIN_REQUIRED_ERROR,
  });
});

test("adminGuard: platform admin passes (returns null)", async () => {
  assert.equal(await adminGuard(deps({ id: "u1" }, true)), null);
});

test("adminGuard: a failing session lookup or admin check fails closed", async () => {
  const boom = async () => {
    throw new Error("boom");
  };
  assert.equal(
    await isCurrentUserPlatformAdmin({ getSession: boom, isAdmin: async () => true }),
    false,
  );
  assert.equal(
    await isCurrentUserPlatformAdmin({
      getSession: async () => ({ client: {} as never, user: { id: "u1" } }),
      isAdmin: boom,
    }),
    false,
  );
});

// --- every admin-only action is guarded ------------------------------------

const GUARDED_FILES = [
  "tenants.ts",
  "variants.ts",
  "lifecycle.ts",
  "deploy.ts",
  "domains.ts",
  "stats.ts",
  "leads.ts",
  "site-settings.ts",
];

function exportedFunctions(src: string): Array<{ name: string; body: string }> {
  const parts = src.split(/^export async function /m).slice(1);
  return parts.map((p) => ({
    name: p.slice(0, p.indexOf("(")),
    body: p.slice(0, 900), // the guard must be among the first statements
  }));
}

for (const file of GUARDED_FILES) {
  test(`${file}: every exported server action checks platform admin first`, () => {
    const fns = exportedFunctions(read(file));
    assert.ok(fns.length > 0, "no exported actions found");
    for (const fn of fns) {
      assert.match(
        fn.body,
        /await adminGuard\(\)|isCurrentUserPlatformAdmin\(\)/,
        `${file}: ${fn.name} has no platform-admin guard`,
      );
    }
  });
}

test("guard runs before any database access in each guarded action", () => {
  for (const file of GUARDED_FILES) {
    for (const fn of exportedFunctions(read(file))) {
      const guardAt = fn.body.search(/await adminGuard\(\)|isCurrentUserPlatformAdmin\(\)/);
      const dbAt = fn.body.search(/getAdminClient\(\)|\.from\(/);
      if (dbAt !== -1) {
        assert.ok(guardAt !== -1 && guardAt < dbAt, `${file}: ${fn.name} touches the database before the guard`);
      }
    }
  }
});

// --- token-authorized paths stay unguarded ---------------------------------

const TOKEN_AUTHORIZED = [
  "getClientReviewSession",
  "selectClientVariantByReviewToken",
  "mixClientVariantsByReviewToken",
  "getClientVariantRegenState",
  "selectClientVariantGeneration",
  "regenerateSelectedVariantByReviewToken",
];

test("client-review.ts: token-authorized actions are not admin-guarded", () => {
  const src = read("client-review.ts");
  assert.doesNotMatch(src, /_guard"/, "client-review.ts must not import the admin guard");
  assert.doesNotMatch(src, /adminGuard|isCurrentUserPlatformAdmin/);
  const names = exportedFunctions(src).map((f) => f.name);
  for (const n of TOKEN_AUTHORIZED) assert.ok(names.includes(n), `${n} missing`);
  // Everything exported is either token-authorized or the internal-callable
  // token minter (ensureClientReviewToken, used server-side by onboarding).
  for (const n of names) {
    assert.ok(
      TOKEN_AUTHORIZED.includes(n) || n === "ensureClientReviewToken",
      `unexpected export in client-review.ts: ${n}`,
    );
  }
});

test("client-review.ts applies templates through the unguarded internal helper", () => {
  const src = read("client-review.ts");
  assert.match(src, /applyTemplateUnguarded/);
  assert.doesNotMatch(src, /\bapplyTemplate\(/);
  assert.doesNotMatch(src, /from "\.\/site-settings"/);
});

test("applyTemplate (public action) is guarded and delegates to the helper", () => {
  const src = read("site-settings.ts");
  const at = src.indexOf("export async function applyTemplate(");
  const chunk = src.slice(at, at + 400);
  assert.ok(chunk.indexOf("adminGuard()") !== -1);
  assert.ok(chunk.indexOf("adminGuard()") < chunk.indexOf("applyTemplateUnguarded("));
});

test("the unguarded helper lives in a non-'use server' module", () => {
  assert.doesNotMatch(read("_apply-template.ts"), /^["']use server["']/m);
  assert.doesNotMatch(read("_guard.ts"), /^["']use server["']/m);
});
