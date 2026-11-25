"use client";

import { useActionState, useState } from "react";
import { Button, FormProblems } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { reviewDocumentAction, viewDocumentAction } from "../document-actions";

const STATUS: Record<string, [string, string]> = {
  submitted: ["To check", "bg-warning/15 text-warning"],
  approved: ["✓ Approved", "bg-success/15 text-success"],
  rejected: ["Rejected", "bg-danger/15 text-danger"],
};

/** One uploaded document: open it privately, then approve or reject with a reason. */
export function DocumentReview({ id, label, status, rejectionReason }: { id: string; label: string; status: string; rejectionReason: string | null }) {
  const [state, action, pending] = useActionState(reviewDocumentAction.bind(null, id), {} as FormState);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [badge, tone] = STATUS[status] ?? [status, "bg-surface text-fg-muted"];

  async function open() {
    setOpening(true);
    setError(null);
    // Open the tab first (browsers block pop-ups opened after a wait), then point it at the private link.
    const tab = window.open("about:blank", "_blank");
    const res = await viewDocumentAction(id);
    setOpening(false);
    if ("url" in res && tab) tab.location.href = res.url;
    else {
      tab?.close();
      setError("error" in res ? res.error : "Couldn't open that document.");
    }
  }

  return (
    <li className="flex flex-col gap-2 rounded-[var(--radius-md)] bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{badge}</span>
      </div>
      {rejectionReason && status === "rejected" && <p className="text-danger">{rejectionReason}</p>}
      {(error || state.error) && <p className="text-danger">{error ?? state.error}</p>}
      {state.ok ? (
        <p className="text-success">{state.message}</p>
      ) : (
        <form action={action} className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" onClick={() => void open()} disabled={opening}>
            {opening ? "Opening..." : "View"}
          </Button>
          {status === "submitted" && (
            <>
              <Button type="submit" name="decision" value="approve" disabled={pending}>
                Approve
              </Button>
              <input name="reason" placeholder="Reason if rejecting" className="min-h-11 flex-1 rounded-[var(--radius-md)] border border-border bg-bg px-3" />
              <Button type="submit" name="decision" value="reject" variant="secondary" disabled={pending}>
                Reject
              </Button>
            </>
          )}
          <FormProblems />
        </form>
      )}
    </li>
  );
}
