// =============================================================================
// Onboarding proof
//
// The onboarding actions are public server actions that take a tenant ID from
// the browser. A tenant ID alone must not be enough to act on that tenant, so
// the server hands the browser a proof when it creates the tenant (step 1), and
// the final step (which returns the portal token) refuses to run without it.
//
// The proof is an HMAC of the tenant ID, so it needs no storage: only a caller
// that was given it by step 1 can present it, and it is useless for any other
// tenant. Not a "use server" module, so none of this is callable from the
// browser.
//
// Secret: ONBOARDING_PROOF_SECRET if set, otherwise the WaaS service-role key
// (already server-only and present wherever onboarding runs). Rotating the
// secret only invalidates onboarding sessions that are open at that moment.
// =============================================================================

import { createHmac, timingSafeEqual } from "node:crypto";

const CONTEXT = "waas-onboarding-proof:v1:";

function getSecret(): string | null {
  const s =
    process.env.ONBOARDING_PROOF_SECRET?.trim() ||
    process.env.WAAS_SUPABASE_SERVICE_ROLE_KEY?.trim();
  return s ? s : null;
}

/** Proof for a tenant, or null when no secret is configured. */
export function signOnboardingProof(tenantId: string): string | null {
  const secret = getSecret();
  if (!secret || !tenantId) return null;
  return createHmac("sha256", secret).update(CONTEXT + tenantId).digest("hex");
}

/** True only for the proof that signOnboardingProof issued for this tenant. */
export function verifyOnboardingProof(
  tenantId: string,
  proof: string | null | undefined,
): boolean {
  if (typeof proof !== "string" || proof.length === 0) return false;
  const expected = signOnboardingProof(tenantId);
  if (!expected) return false;
  const a = Buffer.from(proof);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
