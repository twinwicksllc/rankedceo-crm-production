import test from "node:test";
import assert from "node:assert/strict";
import { SupabaseAdapter } from "./SupabaseAdapter.js";

const KEYS = [
  "NEXT_PUBLIC_WAAS_SUPABASE_URL",
  "SUPABASE_URL",
  "WAAS_SUPABASE_SERVICE_ROLE_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
] as const;

test("SupabaseAdapter can be constructed with no credentials and only fails when queried", async () => {
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  try {
    // A UI-only scenario (the upgrade-tenant reset) runs with no service-role key.
    const db = new SupabaseAdapter();
    await assert.rejects(
      () => db.insert("qa_runs", { run_id: "x" }),
      /Supabase credentials are required/,
    );
  } finally {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
});
