/**
 * Shop opening hours, in Lagos time. Pure functions (no database), shared by
 * the shop pages and checkout. A shop with no hours set counts as closed.
 * Days: 0 = Sunday ... 6 = Saturday. Times are "HH:MM"; closing may be
 * "24:00" (midnight). A day's closing is always after its opening (shops open
 * past midnight aren't supported yet).
 */
export type DayHours = { weekday: number; opens: string; closes: string };
export type ShopHours = DayHours[];

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
const TIMEZONE = "Africa/Lagos";

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The weekday and minutes since midnight in Lagos at this moment. */
function lagos(now: Date): { weekday: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TIMEZONE, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return { weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(part("weekday")), minute: Number(part("hour")) * 60 + Number(part("minute")) };
}

export function isOpenAt(hours: ShopHours, now: Date): boolean {
  const { weekday, minute } = lagos(now);
  const today = hours.find((h) => h.weekday === weekday);
  return Boolean(today && minute >= minutes(today.opens) && minute < minutes(today.closes));
}

/** 12-hour time for people: "8:00am", "8:30pm", "midnight". */
export function clockText(hhmm: string): string {
  const total = minutes(hhmm);
  if (total === 0 || total === 24 * 60) return "midnight";
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")}${h < 12 ? "am" : "pm"}`;
}

/** When a closed shop opens next: "today at 8:00am", "tomorrow at 8:00am", "Monday at 9:00am". Null if it's open now or has no hours. */
export function nextOpening(hours: ShopHours, now: Date): string | null {
  if (hours.length === 0 || isOpenAt(hours, now)) return null;
  const { weekday, minute } = lagos(now);
  for (let ahead = 0; ahead < 8; ahead++) {
    const day = (weekday + ahead) % 7;
    const h = hours.find((x) => x.weekday === day);
    if (!h || (ahead === 0 && minutes(h.opens) <= minute)) continue;
    const when = ahead === 0 ? "today" : ahead === 1 ? "tomorrow" : WEEKDAY_NAMES[day];
    return `${when} at ${clockText(h.opens)}`;
  }
  return null;
}

/** "Mon to Sat, 8:00am to 8:00pm" style summary; days with the same times are grouped. */
export function hoursSummary(hours: ShopHours): string {
  if (hours.length === 0) return "No opening hours set";
  const sorted = [...hours].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7)); // Monday first
  const groups: { days: number[]; opens: string; closes: string }[] = [];
  for (const h of sorted) {
    const last = groups.at(-1);
    const prevDay = last?.days.at(-1);
    if (last && last.opens === h.opens && last.closes === h.closes && prevDay !== undefined && (prevDay + 1) % 7 === h.weekday) last.days.push(h.weekday);
    else groups.push({ days: [h.weekday], opens: h.opens, closes: h.closes });
  }
  const short = (d: number) => WEEKDAY_NAMES[d]!.slice(0, 3);
  return groups
    .map((g) => {
      const days = g.days.length === 1 ? short(g.days[0]!) : `${short(g.days[0]!)} to ${short(g.days.at(-1)!)}`;
      const time = g.opens === "00:00" && g.closes === "24:00" ? "open all day" : `${clockText(g.opens)} to ${clockText(g.closes)}`;
      return `${days}, ${time}`;
    })
    .join("; ");
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Checks hours a business entered: at least one day, valid times, closing after opening. */
export function checkHours(hours: ShopHours): { ok: true } | { ok: false; error: string } {
  if (hours.length === 0) return { ok: false, error: "Choose at least one day you're open." };
  const seen = new Set<number>();
  for (const h of hours) {
    if (!Number.isInteger(h.weekday) || h.weekday < 0 || h.weekday > 6 || seen.has(h.weekday)) return { ok: false, error: "Something went wrong with the days. Please try again." };
    seen.add(h.weekday);
    if (!TIME.test(h.opens) || !(TIME.test(h.closes) || h.closes === "24:00")) return { ok: false, error: "Choose an opening and a closing time." };
    if (minutes(h.closes) <= minutes(h.opens)) return { ok: false, error: "The closing time must be later than the opening time." };
  }
  return { ok: true };
}
