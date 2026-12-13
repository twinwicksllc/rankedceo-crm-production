"use client";

// =============================================================================
// app/edit/[reviewToken]/approval-panel.tsx
// Modal for "Undo Approval". F3: prospects no longer approve before launch
// (review is an internal queue), so the old "Approve & Publish" form and its
// subscription gate are gone. This modal remains only so a site approved before
// the change can still be un-approved.
// =============================================================================

import { useState, useTransition } from "react";
import { useEscapeKey } from "@/hooks/use-escape-key";
import { revokeClientApproval } from "@/lib/waas/actions/client-edit";
import type { EditorSessionProps } from "./editor-shell";

// ---------------------------------------------------------------------------
// Main ApprovalPanel
// ---------------------------------------------------------------------------

interface ApprovalPanelProps {
  session: EditorSessionProps;
  onClose: () => void;
  onCompleted: (kind: "revoked") => void;
}

export function ApprovalPanel({
  session,
  onClose,
  onCompleted,
}: ApprovalPanelProps) {
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  useEscapeKey(onClose);

  const submit = () => {
    setError(null);
    start(async () => {
      try {
        const r = await revokeClientApproval(session.reviewToken);
        if (!r.success) {
          setError(r.error ?? "Unable to revoke approval.");
          return;
        }
        onCompleted("revoked");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Unexpected error.");
      }
    });
  };

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm px-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Undo approval"
        className="w-full max-w-md rounded-lg bg-white shadow-2xl ring-1 ring-slate-200"
      >
        <div className="border-b border-slate-200 px-6 py-4">
          <div className="text-base font-semibold text-slate-900">
            Undo Approval?
          </div>
          <p className="mt-1 text-sm text-slate-600">
            You can keep editing your site.
          </p>
        </div>

        {error && (
          <div className="mx-6 mt-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-6 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={submit}
            className="rounded-md bg-amber-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isPending ? "Working…" : "Yes, Undo Approval"}
          </button>
        </div>
      </div>
    </div>
  );
}
