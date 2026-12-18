import type { Metadata } from "next";
import { platformCityScope } from "@/modules/access";
import { listCitiesForAdmin } from "@/modules/geo/server";
import { getActor } from "@/modules/identity/server";
import { ANNOUNCEMENT_AUDIENCES, listActiveBanners, listAnnouncements, type SentAnnouncement } from "@/modules/operations/server";
import { Alert, Card } from "@/ui";
import { previewAnnouncementAction, sendAnnouncementAction, stopBannerAction } from "./actions";
import { StopBannerButton } from "./stop-banner";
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
  const banners = await listActiveBanners(actor).catch(() => []);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold">Announcements</h1>
        <p className="text-sm text-fg-muted">
          Tell riders, businesses or customers something, for example bad weather, a public holiday or a new feature: as a phone notification (only
          people who turned notifications on get it), as a banner scrolling across the top of the app until you turn it off, or both. You&apos;ll see who
          gets it before it goes, and everything is recorded below.
        </p>
      </div>
      {banners.length > 0 && (
        <section className="flex flex-col gap-2 rounded-[var(--radius-lg)] border-2 border-primary/40 bg-bg p-4" aria-labelledby="live-h">
          <h2 id="live-h" className="font-semibold">
            Showing in the app now ({banners.length})
          </h2>
          <ul className="flex flex-col gap-2">
            {banners.map((b) => (
              <li key={b.id} className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-border p-3 text-sm sm:flex-row sm:items-start sm:justify-between">
                <span className="flex min-w-0 flex-col">
                  <span className="font-semibold">{b.title}</span>
                  <span className="whitespace-pre-wrap">{b.body}</span>
                  <span className="text-xs text-fg-muted">
                    {ANNOUNCEMENT_AUDIENCES[b.audience] ?? b.audience} {b.city ? `in ${b.city}` : "in every city"} · since {time.format(new Date(b.startedAt))}
                    {b.byName ? ` · by ${b.byName}` : ""}
                  </span>
                </span>
                <div className="sm:w-40">
                  <StopBannerButton action={stopBannerAction.bind(null, b.id)} />
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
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
                {time.format(a.at)} · {ANNOUNCEMENT_AUDIENCES[a.audience] ?? a.audience} {a.city ? `in ${a.city}` : "in every city"}
                {a.push ? ` · notification to ${a.recipients}` : ""}
                {a.banner ? " · banner" : ""}
                {a.by ? ` · by ${a.by}` : ""}
              </p>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
