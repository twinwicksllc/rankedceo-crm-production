import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { getAdminClient } from "./_shared";

const WAAS_URL = "https://waas-project.example.supabase.co";
const CRM_URL = "https://crm-project.example.supabase.co";

function withEnv(env: Record<string, string | undefined>, fn: () => void) {
  const prev: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) {
    prev[k] = process.env[k];
    if (env[k] === undefined) delete process.env[k];
    else process.env[k] = env[k];
  }
  try {
    fn();
  } finally {
    for (const k of Object.keys(env)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("getAdminClient targets the WaaS project even when CRM variables are set", () => {
  withEnv(
    {
      NEXT_PUBLIC_WAAS_SUPABASE_URL: WAAS_URL,
      WAAS_SUPABASE_SERVICE_ROLE_KEY: "waas-service-key",
      NEXT_PUBLIC_SUPABASE_URL: CRM_URL,
      SUPABASE_SERVICE_ROLE_KEY: "crm-service-key",
    },
    () => {
      const client = getAdminClient() as unknown as { supabaseUrl: string };
      assert.equal(client.supabaseUrl, WAAS_URL);
    },
  );
});

test("getAdminClient throws instead of falling back to the CRM project", () => {
  withEnv(
    {
      NEXT_PUBLIC_WAAS_SUPABASE_URL: undefined,
      WAAS_SUPABASE_SERVICE_ROLE_KEY: undefined,
      NEXT_PUBLIC_SUPABASE_URL: CRM_URL,
      SUPABASE_SERVICE_ROLE_KEY: "crm-service-key",
    },
    () => {
      assert.throws(() => getAdminClient(), /WaaS Supabase admin env vars/);
    },
  );
  withEnv(
    {
      NEXT_PUBLIC_WAAS_SUPABASE_URL: WAAS_URL,
      WAAS_SUPABASE_SERVICE_ROLE_KEY: undefined,
    },
    () => {
      assert.throws(() => getAdminClient(), /WaaS Supabase admin env vars/);
    },
  );
});

// ---------------------------------------------------------------------------
// Boundary check (E3 / DEC-0025): the admin actions must not build a CRM
// client for WaaS data. The only CRM-project use allowed in this folder is the
// signed-in-session lookup (`@/lib/supabase/server`) for operator identity, and
// only in the two files listed below (the platform-admin guard
// and the operator-identity lookup).
// ---------------------------------------------------------------------------

const ADMIN_DIR = __dirname;
const SESSION_IDENTITY_FILES = new Set(["_versioning.ts", "_guard.ts"]);

function adminSources(): Array<{ name: string; text: string }> {
  return readdirSync(ADMIN_DIR)
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .map((name) => ({
      name,
      text: readFileSync(path.join(ADMIN_DIR, name), "utf8"),
    }));
}

/** Strip comments so documentation that names the old variables is allowed. */
function code(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
}

test("no admin action reads the CRM project's URL or service key", () => {
  for (const { name, text } of adminSources()) {
    const src = code(text);
    assert.doesNotMatch(
      src,
      /process\.env\.NEXT_PUBLIC_SUPABASE_URL/,
      `${name} reads NEXT_PUBLIC_SUPABASE_URL`,
    );
    assert.doesNotMatch(
      src,
      /process\.env\.SUPABASE_SERVICE_ROLE_KEY/,
      `${name} reads SUPABASE_SERVICE_ROLE_KEY`,
    );
    assert.doesNotMatch(
      src,
      /@\/lib\/supabase\/admin/,
      `${name} imports the CRM admin client`,
    );
  }
});

test("only the identity files use the CRM session client", () => {
  const users = adminSources()
    .filter(({ text }) => /@\/lib\/supabase\/server/.test(code(text)))
    .map(({ name }) => name)
    .sort();
  assert.deepEqual(users, [...SESSION_IDENTITY_FILES].sort());
});

test("session client is used for auth identity only, never for table access", () => {
  for (const name of SESSION_IDENTITY_FILES) {
    const src = code(readFileSync(path.join(ADMIN_DIR, name), "utf8"));
    // Look at each top-level function that creates a session client: it may
    // call .auth.* and helpers, but must not read or write tables itself.
    // Table access goes through getAdminClient() in other functions.
    const chunks = src.split(/\nexport (?:async )?function |\nasync function |\nfunction /);
    const sessionChunks = chunks.filter((c) => /createServerClient\(|createClient\(/.test(c));
    assert.ok(sessionChunks.length > 0, `${name}: expected a session-client function`);
    for (const chunk of sessionChunks) {
      assert.doesNotMatch(
        chunk,
        /\.from\(|\.rpc\(/,
        `${name}: a function that creates the session client also queries tables`,
      );
    }
  }
});
