// =============================================================================
// lib/waas/preview-access.ts
// Free-build-first funnel (job F7): /_preview/[tenantId] must never render a
// tenant's site from a bare tenant ID. It renders only for a platform admin
// session, or when the request carries the tenant's own review token.
// =============================================================================

import { timingSafeEqual } from "node:crypto";

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function canViewPreview(input: {
  isAdmin: boolean;
  /** `?token=` from the request, if any. */
  tokenParam?: string | null;
  /** The tenant's stored client_review_token, if any. */
  tenantToken?: string | null;
}): boolean {
  if (input.isAdmin) return true;
  const given = input.tokenParam?.trim();
  const stored = input.tenantToken?.trim();
  if (!given || !stored) return false;
  return safeEqual(given, stored);
}
