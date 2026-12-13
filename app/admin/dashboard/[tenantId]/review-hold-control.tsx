"use client";

// =============================================================================
// Review hold control (job F3). Admin-only. Holding a tenant pauses their
// launch path (no checkout / launch button); the portal shows a neutral
// "we'll be in touch". The reason below is internal and never shown to them.
// =============================================================================

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import {
  holdTenantLaunch,
  releaseTenantLaunchHold,
} from "@/lib/waas/actions/admin";
import { HOLD_REASON_MAX } from "@/lib/waas/review-hold";

interface Props {
  tenantId: string;
  held: boolean;
  reason: string | null;
  heldAt: string | null;
  heldBy: string | null;
}

export function ReviewHoldControl({ tenantId, held, reason, heldAt, heldBy }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<{ success: boolean; error?: string }>) => {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (!res.success) {
      setError(res.error ?? "Something went wrong.");
      return;
    }
    setOpen(false);
    setNote("");
    router.refresh();
  };

  return (
    <div
      data-testid="review-hold-control"
      className="mb-6 rounded-xl border border-white/10 bg-white/5 px-5 py-4"
    >
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-semibold text-white">
            Internal review hold{" "}
            {held && (
              <span className="ml-2 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                Held
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-white/40">
            {held
              ? "Launch is paused for this tenant. They see a neutral “we’ll be in touch” instead of the launch button."
              : "Hold pauses this tenant’s launch path. Use it for quality or abuse review, or after a paid tenant fails a check."}
          </p>
          {held && (reason || heldAt) && (
            <p className="mt-1 text-xs text-white/50">
              {reason ? `Reason: ${reason}` : null}
              {heldAt ? ` · since ${new Date(heldAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : null}
              {heldBy ? ` · by ${heldBy === "system" ? "system" : "admin"}` : null}
            </p>
          )}
        </div>
        {held ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => releaseTenantLaunchHold(tenantId))}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {busy ? "Releasing…" : "Release hold"}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="rounded-lg border border-amber-500/40 px-4 py-2 text-sm font-semibold text-amber-300 hover:bg-amber-500/10"
          >
            Place hold
          </button>
        )}
      </div>
      {!held && open && (
        <div className="mt-3">
          <label htmlFor="hold-note" className="block text-xs text-white/50 mb-1">
            Internal note (not shown to the prospect)
          </label>
          <textarea
            id="hold-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={HOLD_REASON_MAX}
            rows={2}
            className="w-full rounded-md border border-white/15 bg-black/20 px-3 py-2 text-sm text-white"
          />
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => run(() => holdTenantLaunch(tenantId, note))}
              className="rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
            >
              {busy ? "Holding…" : "Confirm hold"}
            </button>
          </div>
        </div>
      )}
      {error && <p className="mt-2 text-xs text-red-300">{error}</p>}
    </div>
  );
}
