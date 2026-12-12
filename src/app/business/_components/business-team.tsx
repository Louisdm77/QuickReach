"use client";

import { useActionState } from "react";
import Link from "next/link";
import type { Route } from "next";
import type { BusinessStaffMember } from "@/modules/organizations";
import { Alert, buttonClasses, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";
import { addBusinessStaffAction, removeBusinessStaffAction, setStaffWithdrawalPermissionAction } from "../actions";

export function BusinessTeam({
  organizationId,
  slug,
  branches,
  members,
}: {
  organizationId: string;
  slug: string;
  branches: { id: string; name: string }[];
  members: BusinessStaffMember[];
}) {
  const [addState, addAction] = useActionState(addBusinessStaffAction.bind(null, organizationId, slug), {} as FormState);
  const [removeState, removeAction] = useActionState(removeBusinessStaffAction.bind(null, organizationId, slug), {} as FormState);
  const [permissionState, permissionAction] = useActionState(setStaffWithdrawalPermissionAction.bind(null, organizationId, slug), {} as FormState);

  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <h2 className="text-lg font-semibold">Security verification</h2>
        <p className="mt-1 text-sm text-fg-muted">Adding or removing team members requires a recent authenticator check. Set up your authenticator app first, or verify with the latest 6-digit code before continuing.</p>
        <Link href={("/mfa/verify?next=" + encodeURIComponent("/business/" + slug + "/team")) as Route} className={buttonClasses("secondary") + " mt-3 w-full"}>Set up or verify authenticator</Link>
      </section>
      <section className="rounded-[var(--radius-lg)] border border-border bg-bg p-4">
        <h2 className="text-lg font-semibold">Add business team member</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Each person must first create a QuickReach account and verify their email. Add the same email they used to register. A business manager can access all branches; branch managers and staff are assigned to one branch.
        </p>
        <form action={addAction} className="mt-4 flex flex-col gap-3" key={addState.ok ? addState.message : "add"}>
          {addState.error && <Alert tone="danger">{addState.error}</Alert>}
          {addState.ok && addState.message && <Alert tone="success">{addState.message}</Alert>}
          <label className="flex flex-col gap-1 text-sm font-medium">
            Team member account email
            <input name="email" type="email" required autoComplete="email" placeholder="staff@example.com" className="min-h-11 rounded-lg border border-border bg-bg px-3" />
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Role
            <select name="role" defaultValue="staff" className="min-h-11 rounded-lg border border-border bg-bg px-3">
              <option value="manager">Business manager — oversee all branches and daily operations</option>
              <option value="branch_manager">Branch manager — manage one branch</option>
              <option value="staff">Staff — perform assigned branch duties</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm font-medium">
            Assign branch (not needed for a business manager)
            <select name="branchId" defaultValue="" className="min-h-11 rounded-lg border border-border bg-bg px-3">
              <option value="" disabled>Choose a branch</option>
              {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <SubmitButton pendingLabel="Adding staff...">Add staff member</SubmitButton>
        </form>
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold">Current business team</h2>
          <p className="text-sm text-fg-muted">Each person uses their own QuickReach login. Revoking access does not delete their account.</p>
        </div>
        {removeState.error && <Alert tone="danger">{removeState.error}</Alert>}
        {removeState.ok && removeState.message && <Alert tone="success">{removeState.message}</Alert>}
        {permissionState.error && <Alert tone="danger">{permissionState.error}</Alert>}
        {permissionState.ok && permissionState.message && <Alert tone="success">{permissionState.message}</Alert>}
        {members.length === 0 ? (
          <p className="rounded-lg border border-border p-4 text-sm text-fg-muted">No branch staff have been added yet.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {members.map((member) => (
              <li key={member.id} className="flex flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-semibold">{member.name}</p>
                  <p className="break-all text-sm text-fg-muted">{member.email ?? "No email on account"}</p>
                  <p className="mt-1 text-sm">{member.role === "manager" ? "Business manager" : member.role === "branch_manager" ? "Branch manager" : "Staff"} · {member.branchName}</p>
                  {member.role !== "manager" && <p className="mt-1 text-xs text-fg-muted">{member.canWithdraw ? "Can withdraw branch funds" : "Cannot withdraw branch funds"}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {member.role === "staff" && (
                    <form action={permissionAction}>
                      <input type="hidden" name="memberId" value={member.id} />
                      <input type="hidden" name="allowed" value={String(!member.canWithdraw)} />
                      <SubmitButton pendingLabel="Saving..." variant="secondary">{member.canWithdraw ? "Revoke withdrawal access" : "Grant withdrawal access"}</SubmitButton>
                    </form>
                  )}
                  <form action={removeAction} className="shrink-0">
                  <input type="hidden" name="memberId" value={member.id} />
                    <SubmitButton pendingLabel="Removing..." variant="secondary">Remove access</SubmitButton>
                  </form>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
