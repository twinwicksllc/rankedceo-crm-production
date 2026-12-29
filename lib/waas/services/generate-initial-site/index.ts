import type { WaasTenant } from "@/lib/waas/types";
import type { InitialSiteBuildResult } from "./types";
import {
  resolveTemplate,
  buildTier1Variant,
  persistTier1Variant,
} from "./tier1";
import { buildInitialSiteTier2Context, runGeminiEnhancement } from "./tier2";
import { buildProfile } from "./profile";
import { getAdminClient } from "./_shared";
import { sendTenantNotification } from "@/lib/waas/services/notifications";
import { getPortalUrl } from "@/lib/waas/portal-url";
import { getTenantAiAccess } from "@/lib/waas/ai-access";
import { advanceFunnelStage } from "@/lib/waas/funnel";
import { upsertTenantSiteConfigWithFallback } from "@/lib/waas/templates/site-template-db";

export type { InitialSiteBuildResult } from "./types";
export {
  buildInitialSiteTier2Context,
  type InitialSiteTier2Context,
} from "./tier2";

export async function generateInitialSiteFromTemplate(
  tenantId: string,
  tenant: WaasTenant,
): Promise<InitialSiteBuildResult> {
  let templateSlug = "modern";

  try {
    // ── Resolve template ────────────────────────────────────────────────────
    const template = await resolveTemplate(tenantId, tenant);
    templateSlug = template.slug;

    // ── Tier 1: deterministic build ─────────────────────────────────────────
    const tier1 = buildTier1Variant(tenant, template);
    await persistTier1Variant(tenantId, tier1);

    // FIX #2 & #5: Record Tier 1 completion and set Tier 2 status before dispatching
    const supabase = getAdminClient();
    // Funnel stage: the free starter build is ready to view. Forward-only, so a
    // re-run for a tenant that has already paid or gone live changes nothing.
    const funnelResult = await advanceFunnelStage(
      supabase,
      tenantId,
      "free_build_ready",
    );
    if (!funnelResult.ok) {
      console.warn(
        `[WaaS] funnel stage free_build_ready not recorded for tenant ${tenantId}: ${funnelResult.reason}`,
      );
    }

    // Funnel (F7): the free build is deterministic Tier 1 only. Tier 2 (Gemini)
    // runs only once the tenant has paid (or is live), so a re-run of the build
    // after payment enhances it and a fresh free build never spends AI.
    const aiAccess = await getTenantAiAccess(supabase, tenantId);
    const tier2Dispatched =
      Boolean(process.env.GEMINI_API_KEY) && aiAccess.unlocked;
    await upsertTenantSiteConfigWithFallback(supabase, {
      tenant_id: tenantId,
      initial_build_completed_at: new Date().toISOString(),
      ai_enhancement_status: tier2Dispatched ? "in_progress" : null,
      updated_at: new Date().toISOString(),
    });

    // ── Tier 2: Gemini enhancement — tracked promise chain (was fire-and-forget) ──
    const profile = buildProfile(tenant);
    let tier2Promise: Promise<void> | undefined;
    if (tier2Dispatched) {
      const { tenantContext, existingBento } = buildInitialSiteTier2Context(
        tenant,
        tier1.sections,
      );
      tier2Promise = runGeminiEnhancement(
        tenantId,
        tier1,
        profile,
        template,
        supabase,
        tenantContext,
        existingBento,
      )
        .then(async () => {
          const { data: configRow, error: statusError } = await supabase
            .from("tenant_site_config")
            .select("ai_enhancement_status")
            .eq("tenant_id", tenantId)
            .maybeSingle();

          if (
            statusError ||
            (configRow as { ai_enhancement_status?: string } | null)
              ?.ai_enhancement_status !== "completed"
          ) {
            console.warn(
              `[WaaS] Tier 2 did not complete for tenant ${tenantId} — skipping notification`,
            );
            return;
          }

          // Initiative 7 (docs/waas/AUDIT_TO_WEBSITE_FLOW_RECOMMENDATIONS.md):
          // the enhancement pass was previously fire-and-forget with no
          // client-visible completion signal. Notify now that Tier 2 is done
          // so the client knows to go look again instead of reviewing a
          // stale Tier 1 variant. Best-effort — never blocks the DB write.
          try {
            const { data: configRow } = await supabase
              .from("tenant_site_config")
              .select("client_review_token")
              .eq("tenant_id", tenantId)
              .maybeSingle();

            const reviewToken = (configRow as { client_review_token?: string } | null)
              ?.client_review_token;

            if (reviewToken) {
              const portalUrl = getPortalUrl(reviewToken, "overview");
              if (!portalUrl) {
                console.warn(
                  `[WaaS] Tier 2 complete for tenant ${tenantId} but its review token is not a portal token — skipping notification`,
                );
                return;
              }

              await sendTenantNotification({
                type: "ai_enhancement_ready",
                tenantId,
                data: {
                  businessName: tenant.brand_config?.business_name ?? tenant.legal_name ?? undefined,
                  reviewUrl: portalUrl,
                },
                dedupKey: `ai_enhancement_ready:${tenantId}`,
                dedupWindowHours: 24,
              });
            } else {
              console.warn(
                `[WaaS] Tier 2 complete for tenant ${tenantId} but no review token found — skipping notification`,
              );
            }
          } catch (notifyErr) {
            console.error(
              `[WaaS] ai_enhancement_ready notification failed for tenant ${tenantId}:`,
              notifyErr,
            );
          }
        })
        .catch(async (err: unknown) => {
          const message =
            err instanceof Error ? err.message : "Unknown Gemini error";
          console.error(
            `[WaaS] Tier 2 Gemini enhancement failed for tenant ${tenantId}:`,
            message,
          );
          await upsertTenantSiteConfigWithFallback(supabase, {
            tenant_id: tenantId,
            ai_enhancement_status: "failed",
            updated_at: new Date().toISOString(),
          });
        })
        .catch((err: unknown) => {
          // Status bookkeeping above can itself fail; never let this reject.
          console.error(
            `[WaaS] Tier 2 bookkeeping failed for tenant ${tenantId}:`,
            err,
          );
        });
    }

    return {
      tier1Success: true,
      tier2Dispatched,
      templateSlug,
      tier2Promise,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";

    // FIX #5: Record Tier 1 failure to DB so the admin dashboard can surface it
    try {
      const supabase = getAdminClient();
      await upsertTenantSiteConfigWithFallback(supabase, {
        tenant_id: tenantId,
        ai_enhancement_status: "failed",
        updated_at: new Date().toISOString(),
      });
    } catch {
      // Best-effort — don't mask the original Tier 1 error
    }

    return {
      tier1Success: false,
      tier2Dispatched: false,
      templateSlug,
      message,
    };
  }
}
