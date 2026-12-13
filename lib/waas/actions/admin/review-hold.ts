"use server";
import { revalidatePath } from "next/cache";
import {
  clearReviewHold,
  setReviewHold,
  type ReviewHoldResult,
} from "@/lib/waas/review-hold";
import { getAdminClient } from "./_shared";
import type { ActionResult } from "./_shared";
import { adminGuard, currentAdminUserId } from "./_guard";

// Admin-only hold / release for the internal review queue (job F3). A held
// tenant's launch path is paused and the portal shows a neutral "we'll be in
// touch". The reason is admin-only and never shown to the prospect.

const FAILURE: Record<Extract<ReviewHoldResult, { ok: false }>["reason"], string> = {
  column_missing:
    "Review hold is not available yet: migration 038 has not been applied to this database.",
  db_error: "Could not update the hold. Try again.",
  invalid_input: "Missing tenant.",
};

export async function holdTenantLaunch(
  tenantId: string,
  reason?: string,
): Promise<ActionResult<void>> {
  const denied = await adminGuard();
  if (denied) return denied;
  const res = await setReviewHold(getAdminClient(), tenantId, await currentAdminUserId(), reason);
  if (!res.ok) return { success: false, error: FAILURE[res.reason] };
  revalidatePath("/admin/dashboard");
  revalidatePath(`/admin/dashboard/${tenantId}`);
  return { success: true, data: undefined };
}

export async function releaseTenantLaunchHold(
  tenantId: string,
): Promise<ActionResult<void>> {
  const denied = await adminGuard();
  if (denied) return denied;
  const res = await clearReviewHold(getAdminClient(), tenantId);
  if (!res.ok) return { success: false, error: FAILURE[res.reason] };
  revalidatePath("/admin/dashboard");
  revalidatePath(`/admin/dashboard/${tenantId}`);
  return { success: true, data: undefined };
}
