import type { Metadata } from "next";
import { platformCityScope } from "@/modules/access";
import { listCitiesForAdmin } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { ANNOUNCEMENT_AUDIENCES, listAnnouncements, type SentAnnouncement } from "@/modules/operations/server";
import { Alert, Card } from "@/ui";
import { previewAnnouncementAction, sendAnnouncementAction } from "./actions";
import { AnnouncementForm } from "./announcement-form";

export const metadata: Metadata = { title: "Announcements" };

const time = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" });

/** Send a phone notification to riders, businesses or customers. */
export default async function OpsAnnouncementsPage() {
  const actor = await getActor();
  if (!actor) return null;
  let sent: SentAnnouncement[];
  try {
    sent = await listAnnouncements(actor);
  } catch {
    return <Alert tone="info">Your role doesn&apos;t include sending announcements.</Alert>;
  }
  const scope = platformCityScope(actor, "promotions.manage");
  const cities = (await listCitiesForAdmin(actor).catch(() => []))
    .filter((c) => scope === "all" || (scope !== "none" && scope.includes(c.id)))
    .map((c) => ({ id: c.id, name: c.name }));
  const audiences = Object.entries(ANNOUNCEMENT_AUDIENCES).map(([value, label]) => ({ value, label }));

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Announcements</h1>
        <p className="text-sm text-fg-muted">
          A phone notification to riders, businesses or customers, for example bad weather, a public holiday or a new feature. Only people who turned on
          notifications get it. You&apos;ll see how many before it goes, and every announcement is recorded below.
        </p>
      </div>
      <Card>
        <AnnouncementForm preview={previewAnnouncementAction} send={sendAnnouncementAction} audiences={audiences} cities={cities} allCities={scope === "all"} />
      </Card>
      <section className="flex flex-col gap-2" aria-labelledby="sent-h">
        <h2 id="sent-h" className="text-sm font-semibold uppercase tracking-wide text-fg-muted">
          Sent ({sent.length})
        </h2>
        {sent.length === 0 && <p className="text-sm text-fg-muted">Nothing sent yet.</p>}
        <ul className="flex flex-col gap-2">
          {sent.map((a, i) => (
            <li key={i} className="rounded-[var(--radius-lg)] border border-border bg-bg p-3 text-sm">
              <p className="font-semibold">{a.title}</p>
              <p className="whitespace-pre-wrap">{a.body}</p>
              <p className="mt-1 text-xs text-fg-muted">
                {time.format(a.at)} · {ANNOUNCEMENT_AUDIENCES[a.audience] ?? a.audience} {a.city ? `in ${a.city}` : "in every city"} · {a.recipients} reached
                {a.by ? ` · by ${a.by}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
