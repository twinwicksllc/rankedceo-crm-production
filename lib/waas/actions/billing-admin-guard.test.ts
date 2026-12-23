import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import { fileURLToPath } from "node:url";

// =============================================================================
// billing-admin-guard.test.ts
// Proves adminUpdateTenantPlan in lib/waas/actions/billing.ts enforces the
// platform-admin guard before any service-role DB client or `tenants` update.
// =============================================================================

interface SessionUser {
  id: string;
  email?: string;
}

interface TenantUpdateCall {
  table: string;
  payload: Record<string, unknown>;
  eqColumn: string;
  eqValue: unknown;
}

interface TestHarness {
  getSessionUser: () => Promise<SessionUser | null>;
  isAdmin: (client: unknown, user: SessionUser) => Promise<boolean>;
  isAdminCalls: Array<{ client: unknown; user: SessionUser }>;
  adminClientCalls: number;
  tenantUpdates: TenantUpdateCall[];
  revalidatedPaths: string[];
}

interface RegisterHooksHandle {
  deregister: () => void;
}

type RegisterHooksFn = (hooks: {
  resolve?: (
    specifier: string,
    context: { parentURL?: string },
    nextResolve: (
      specifier: string,
      context?: { parentURL?: string },
    ) => { url: string; shortCircuit?: boolean },
  ) => { url: string; shortCircuit?: boolean };
  load?: (
    url: string,
    context: Record<string, unknown>,
    nextLoad: (
      url: string,
      context?: Record<string, unknown>,
    ) => { format: string; source: string | Uint8Array; shortCircuit?: boolean },
  ) => { format: string; source: string | Uint8Array; shortCircuit?: boolean };
}) => RegisterHooksHandle;

const HARNESS_SYMBOL_NAME = "rankedceo.billingAdminGuardTestHarness";
const HARNESS_KEY = Symbol.for(HARNESS_SYMBOL_NAME);

const VIRTUAL_MODULES: Record<string, string> = {
  "@/lib/supabase/server": `
    const getHarness = () => globalThis[Symbol.for(${JSON.stringify(HARNESS_SYMBOL_NAME)})];
    export async function createClient() {
      const h = getHarness();
      return {
        __kind: "mock-session-client",
        auth: {
          async getUser() {
            const user = await h.getSessionUser();
            return { data: { user } };
          },
        },
      };
    }
  `,
  "@/lib/auth/admin": `
    const getHarness = () => globalThis[Symbol.for(${JSON.stringify(HARNESS_SYMBOL_NAME)})];
    export async function isPlatformAdmin(client, user) {
      const h = getHarness();
      h.isAdminCalls.push({ client, user });
      return h.isAdmin(client, user);
    }
  `,
  "@supabase/supabase-js": `
    const getHarness = () => globalThis[Symbol.for(${JSON.stringify(HARNESS_SYMBOL_NAME)})];
    export function createClient() {
      const h = getHarness();
      h.adminClientCalls += 1;
      return {
        from(table) {
          return {
            update(payload) {
              return {
                async eq(eqColumn, eqValue) {
                  h.tenantUpdates.push({ table, payload, eqColumn, eqValue });
                  return { error: null };
                },
              };
            },
          };
        },
      };
    }
  `,
  "next/cache": `
    const getHarness = () => globalThis[Symbol.for(${JSON.stringify(HARNESS_SYMBOL_NAME)})];
    export function revalidatePath(path) {
      getHarness().revalidatedPaths.push(path);
    }
  `,
  // Unrelated sibling imports of billing.ts (not exercised by adminUpdateTenantPlan)
  stripe: `export default class Stripe {}`,
  "@/lib/waas/billing-config": `export const WAAS_PLAN_DISPLAY = {};`,
  "@/lib/waas/client-edit/edit-session": `export async function resolveClientEditSession() { return { ok: false, message: "stub" }; }`,
  "@/lib/waas/portal-url": `export function getPortalUrl() { return null; }`,
  "@/lib/waas/launch": `export const LAUNCH_PRICE_ENV = "WAAS_STRIPE_PRICE_LAUNCH";`,
  "@/lib/waas/launch-checkout": `
    export async function readLaunchOffer() { return null; }
    export async function startLaunchCheckout() { return { ok: false, error: "stub" }; }
  `,
};

const MOCK_PREFIX = "mock-billing-guard:///";

let hookHandle: RegisterHooksHandle | null = null;
let prevSupabaseUrl: string | undefined;
let prevServiceRoleKey: string | undefined;

let adminUpdateTenantPlan: (args: {
  tenantId: string;
  packageTier: "hosting_only" | "hosting" | "standard" | "premium";
  interval: "month" | "year" | null;
}) => Promise<{ success: boolean; error?: string }>;
let ADMIN_REQUIRED_ERROR: string;

const harness: TestHarness = {
  getSessionUser: async () => null,
  isAdmin: async () => false,
  isAdminCalls: [],
  adminClientCalls: 0,
  tenantUpdates: [],
  revalidatedPaths: [],
};

before(async () => {
  prevSupabaseUrl = process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  prevServiceRoleKey = process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = "https://example.supabase.co";
  process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";

  (globalThis as Record<symbol, unknown>)[HARNESS_KEY] = harness;

  const registerHooks = (
    nodeModule as unknown as { registerHooks?: RegisterHooksFn }
  ).registerHooks;
  assert.equal(
    typeof registerHooks,
    "function",
    "node:module registerHooks (Node >= 22.15 / 24) is required to mock billing/guard module boundaries",
  );

  const stripTypeScriptTypes = (
    nodeModule as unknown as {
      stripTypeScriptTypes?: (code: string) => string;
    }
  ).stripTypeScriptTypes;
  assert.equal(
    typeof stripTypeScriptTypes,
    "function",
    "node:module stripTypeScriptTypes (Node >= 22.13) is required to load .ts/.mts modules synchronously in the load hook",
  );

  hookHandle = registerHooks!({
    resolve(specifier, context, nextResolve) {
      if (Object.prototype.hasOwnProperty.call(VIRTUAL_MODULES, specifier)) {
        return { url: `${MOCK_PREFIX}${specifier}`, shortCircuit: true };
      }
      try {
        return nextResolve(specifier, context);
      } catch (err) {
        if (specifier.startsWith(".") && !specifier.endsWith(".ts")) {
          return nextResolve(`${specifier}.ts`, context);
        }
        throw err;
      }
    },
    load(url, context, nextLoad) {
      if (url.startsWith(MOCK_PREFIX)) {
        const key = url.slice(MOCK_PREFIX.length);
        return {
          format: "module",
          source: VIRTUAL_MODULES[key],
          shortCircuit: true,
        };
      }
      if (url.startsWith("file:")) {
        const filePath = fileURLToPath(url);
        if (filePath.endsWith(".ts") || filePath.endsWith(".mts")) {
          const source = readFileSync(filePath, "utf8");
          const stripped = stripTypeScriptTypes!(source);
          return {
            format: "module",
            source: stripped,
            shortCircuit: true,
          };
        }
      }
      return nextLoad(url, context);
    },
  });

  const guardMod = (await import(
    new URL("./admin/_guard.ts", import.meta.url).href
  )) as { ADMIN_REQUIRED_ERROR: string };
  ADMIN_REQUIRED_ERROR = guardMod.ADMIN_REQUIRED_ERROR;

  const billingMod = (await import(
    new URL("./billing.ts", import.meta.url).href
  )) as { adminUpdateTenantPlan: typeof adminUpdateTenantPlan };
  adminUpdateTenantPlan = billingMod.adminUpdateTenantPlan;
});

beforeEach(() => {
  harness.getSessionUser = async () => null;
  harness.isAdmin = async () => false;
  harness.isAdminCalls = [];
  harness.adminClientCalls = 0;
  harness.tenantUpdates = [];
  harness.revalidatedPaths = [];
});

after(() => {
  hookHandle?.deregister();
  hookHandle = null;
  delete (globalThis as Record<symbol, unknown>)[HARNESS_KEY];

  if (prevSupabaseUrl === undefined) {
    delete process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL;
  } else {
    process.env.NEXT_PUBLIC_WAAS_SUPABASE_URL = prevSupabaseUrl;
  }
  if (prevServiceRoleKey === undefined) {
    delete process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY;
  } else {
    process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY = prevServiceRoleKey;
  }
});

// --- runtime guard enforcement on adminUpdateTenantPlan --------------------

test("adminUpdateTenantPlan: signed-out caller is denied and issues no tenants update", async () => {
  harness.getSessionUser = async () => null;
  harness.isAdmin = async () => true;

  const result = await adminUpdateTenantPlan({
    tenantId: "tenant-123",
    packageTier: "premium",
    interval: "year",
  });

  assert.deepEqual(result, { success: false, error: ADMIN_REQUIRED_ERROR });
  assert.equal(harness.isAdminCalls.length, 0);
  assert.equal(harness.adminClientCalls, 0);
  assert.equal(harness.tenantUpdates.length, 0);
  assert.equal(harness.revalidatedPaths.length, 0);
});

test("adminUpdateTenantPlan: signed-in non-admin caller is denied and issues no tenants update", async () => {
  const nonAdmin = { id: "user-non-admin", email: "tenant@example.com" };
  harness.getSessionUser = async () => nonAdmin;
  harness.isAdmin = async () => false;

  const result = await adminUpdateTenantPlan({
    tenantId: "tenant-123",
    packageTier: "premium",
    interval: "year",
  });

  assert.deepEqual(result, { success: false, error: ADMIN_REQUIRED_ERROR });
  assert.equal(harness.isAdminCalls.length, 1);
  assert.deepEqual(harness.isAdminCalls[0].user, nonAdmin);
  assert.equal(harness.adminClientCalls, 0);
  assert.equal(harness.tenantUpdates.length, 0);
  assert.equal(harness.revalidatedPaths.length, 0);
});

test("adminUpdateTenantPlan: failing session lookup fails closed and issues no tenants update", async () => {
  harness.getSessionUser = async () => {
    throw new Error("no request context");
  };
  harness.isAdmin = async () => true;

  const result = await adminUpdateTenantPlan({
    tenantId: "tenant-123",
    packageTier: "standard",
    interval: "month",
  });

  assert.deepEqual(result, { success: false, error: ADMIN_REQUIRED_ERROR });
  assert.equal(harness.adminClientCalls, 0);
  assert.equal(harness.tenantUpdates.length, 0);
  assert.equal(harness.revalidatedPaths.length, 0);
});

test("adminUpdateTenantPlan: platform admin passes guard and updates tenants", async () => {
  const admin = { id: "admin-1", email: "admin@rankedceo.com" };
  harness.getSessionUser = async () => admin;
  harness.isAdmin = async () => true;

  const result = await adminUpdateTenantPlan({
    tenantId: "tenant-123",
    packageTier: "premium",
    interval: "year",
  });

  assert.deepEqual(result, { success: true });
  assert.equal(harness.isAdminCalls.length, 1);
  assert.deepEqual(harness.isAdminCalls[0].user, admin);
  assert.equal(harness.adminClientCalls, 1);
  assert.equal(harness.tenantUpdates.length, 1);
  assert.equal(harness.tenantUpdates[0].table, "tenants");
  assert.equal(harness.tenantUpdates[0].eqColumn, "id");
  assert.equal(harness.tenantUpdates[0].eqValue, "tenant-123");
  assert.equal(harness.tenantUpdates[0].payload.package_tier, "premium");
  assert.equal(harness.tenantUpdates[0].payload.plan_interval, "year");
  assert.equal(typeof harness.tenantUpdates[0].payload.updated_at, "string");
  assert.deepEqual(harness.revalidatedPaths, [
    "/admin/dashboard/tenant-123",
    "/admin/dashboard",
  ]);
});

// --- static guard check matching admin/admin-guard.test.ts convention ------

test("billing.ts: adminUpdateTenantPlan checks adminGuard before any database access", () => {
  const src = readFileSync(
    fileURLToPath(new URL("./billing.ts", import.meta.url)),
    "utf8",
  );
  assert.match(src, /import\s*\{\s*adminGuard\s*\}\s*from\s*["']\.\/admin\/_guard["']/);

  const at = src.indexOf("export async function adminUpdateTenantPlan(");
  assert.notEqual(at, -1, "adminUpdateTenantPlan export not found");
  const body = src.slice(at, at + 900);
  const guardAt = body.search(/await adminGuard\(\)/);
  const dbAt = body.search(/getAdminClient\(\)|\.from\(/);

  assert.notEqual(guardAt, -1, "adminUpdateTenantPlan has no adminGuard() call");
  assert.notEqual(dbAt, -1, "adminUpdateTenantPlan has no database call");
  assert.ok(
    guardAt < dbAt,
    "adminUpdateTenantPlan touches the database before adminGuard()",
  );
});
