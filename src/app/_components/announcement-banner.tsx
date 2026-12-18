import { getActor } from "@/modules/identity/server";
import { bannersFor } from "@/modules/operations/server";
import { logger } from "@/platform/logging";

/**
 * Dehlivar's announcements, scrolling across the top of every page for the
 * people they're meant for, until staff turn them off in Admin. Never breaks
 * the page: if anything goes wrong, nothing is shown.
 */
export async function AnnouncementBanner() {
  let banners: { id: string; title: string; body: string }[] = [];
  try {
    banners = await bannersFor(await getActor());
  } catch (error) {
    logger.child({ module: "announcement-banner" }).warn({ err: error }, "could not load announcement banners");
    return null;
  }
  if (banners.length === 0) return null;
  const text = banners.map((b) => `${b.title}: ${b.body}`).join("     •     ");
  return (
    <div role="region" aria-label="Announcement from Dehlivar" className="announcement-banner overflow-hidden bg-accent text-sm font-semibold text-accent-fg">
      {/* Screen readers get the text once; the moving copy is decorative. */}
      <p className="sr-only">{text}</p>
      <div className="announcement-track flex w-max py-2" aria-hidden>
        <span className="whitespace-nowrap px-8">📢 {text}</span>
        <span className="whitespace-nowrap px-8">📢 {text}</span>
      </div>
    </div>
  );
}
