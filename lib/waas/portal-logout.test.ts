import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The logout route only exports POST, so a plain link (GET) errors on every host.
test("logout route only accepts POST", () => {
  const route = readFileSync("app/api/auth/logout/route.ts", "utf8");
  assert.ok(/export async function POST\b/.test(route));
  assert.ok(!/export async function GET\b/.test(route));
});

test("portal Exit control submits a POST form, not a link", () => {
  const shell = readFileSync("app/edit/[reviewToken]/portal-shell.tsx", "utf8");
  assert.ok(
    /<form action="\/api\/auth\/logout" method="post">/.test(shell),
    "form posts to the logout route",
  );
  assert.ok(!/href="\/api\/auth\/logout"/.test(shell), "no GET link to logout");
  assert.ok(/data-testid="logout"/.test(shell));
});
