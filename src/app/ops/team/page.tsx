import type { Metadata } from "next";
import { listCitiesForAdmin } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { listTeam, STAFF_ROLE_LABELS, type StaffMember } from "@/modules/operations/server";
import { Alert, Card } from "@/ui";
import { addStaffRoleAction, removeStaffRoleAction } from "./actions";
import { AddStaffForm, RemoveRoleForm } from "./team-forms";

export const metadata: Metadata = { title: "Team" };

const date = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });

/** The admin team: who has which role and for which cities. Super admins only. */
export default async function OpsTeamPage() {
  const actor = await getActor();
  if (!actor) return null;
  let team: StaffMember[];
  try {
    team = await listTeam(actor);
  } catch {
    return <Alert tone="info">Only super admins can manage the admin team.</Alert>;
  }
  const cities = (await listCitiesForAdmin(actor).catch(() => [])).map((c) => ({ id: c.id, name: c.name }));
  const roles = Object.entries(STAFF_ROLE_LABELS).map(([value, r]) => ({ value, ...r }));

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Team</h1>
        <p className="text-sm text-fg-muted">
          Who can use Admin and what they can do. Each person signs up on Dehlivar with their own email first (not a business or rider account), then you add
          them here. They set up an authenticator app the first time they open Admin. Every change is recorded in Admin activity.
        </p>
      </div>

      <Card>
        <h2 className="mb-3 font-semibold">Add someone</h2>
        <AddStaffForm action={addStaffRoleAction} roles={roles} cities={cities} />
      </Card>

      <section className="flex flex-col gap-2" aria-labelledby="team-h">
        <h2 id="team-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Admin team ({team.length})
        </h2>
        <ul className="flex flex-col gap-2">
          {team.map((p) => (
            <li key={p.userId} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-semibold">
                  {p.name}
                  {p.userId === actor.userId ? " (you)" : ""}
                </span>
                <span className="text-fg-muted">{p.email ?? p.phone ?? ""}</span>
              </div>
              {p.status !== "active" && <p className="font-semibold text-danger">Account {p.status}: they can&apos;t sign in.</p>}
              <ul className="flex flex-col gap-2">
                {p.grants.map((g) => {
                  const label = `${STAFF_ROLE_LABELS[g.role]?.name ?? g.role}${g.city ? ` (${g.city})` : ""}`;
                  return (
                    <li key={g.grantId} className="flex flex-col gap-1 rounded-[var(--radius-md)] border border-border p-3 sm:flex-row sm:items-start sm:justify-between">
                      <span className="flex flex-col">
                        <span className="font-semibold">{label}</span>
                        <span className="text-xs text-fg-muted">
                          {g.city ? `Only ${g.city}` : "All cities"} · since {date.format(g.grantedAt)}
                          {g.grantedBy ? ` · added by ${g.grantedBy}` : ""}
                        </span>
                      </span>
                      {p.userId !== actor.userId && (
                        <div className="sm:w-72">
                          <RemoveRoleForm action={removeStaffRoleAction.bind(null, g.grantId)} label={label} />
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
