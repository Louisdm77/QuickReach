import { describe, expect, it } from "vitest";
import { checkHours, clockText, hoursSummary, isOpenAt, nextOpening, type ShopHours } from "./hours";

// Lagos is UTC+1 all year. 2026-09-30 is a Wednesday.
const lagos = (day: number, hhmm: string) => new Date(`2026-09-${String(day).padStart(2, "0")}T${hhmm}:00+01:00`);
const monToSat: ShopHours = [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "08:00", closes: "20:00" }));

describe("opening hours", () => {
  it("is open inside the hours and closed outside them", () => {
    expect(isOpenAt(monToSat, lagos(30, "08:00"))).toBe(true);
    expect(isOpenAt(monToSat, lagos(30, "19:59"))).toBe(true);
    expect(isOpenAt(monToSat, lagos(30, "20:00"))).toBe(false);
    expect(isOpenAt(monToSat, lagos(30, "07:59"))).toBe(false);
    expect(isOpenAt(monToSat, lagos(27, "12:00"))).toBe(false); // Sunday
    expect(isOpenAt([], lagos(30, "12:00"))).toBe(false); // no hours = closed
    expect(isOpenAt([{ weekday: 3, opens: "00:00", closes: "24:00" }], lagos(30, "23:59"))).toBe(true);
  });

  it("says when a closed shop opens next", () => {
    expect(nextOpening(monToSat, lagos(30, "06:30"))).toBe("today at 8:00am");
    expect(nextOpening(monToSat, lagos(30, "21:00"))).toBe("tomorrow at 8:00am");
    expect(nextOpening(monToSat, lagos(26, "21:00"))).toBe("Monday at 8:00am"); // Saturday night
    expect(nextOpening(monToSat, lagos(30, "12:00"))).toBeNull(); // open now
    expect(nextOpening([], lagos(30, "12:00"))).toBeNull();
    expect(nextOpening([{ weekday: 3, opens: "09:00", closes: "10:00" }], lagos(30, "11:00"))).toBe("Wednesday at 9:00am"); // next week
  });

  it("writes times and summaries for people", () => {
    expect(clockText("08:00")).toBe("8:00am");
    expect(clockText("12:30")).toBe("12:30pm");
    expect(clockText("24:00")).toBe("midnight");
    expect(hoursSummary(monToSat)).toBe("Mon to Sat, 8:00am to 8:00pm");
    expect(hoursSummary([...monToSat, { weekday: 0, opens: "12:00", closes: "18:00" }])).toBe("Mon to Sat, 8:00am to 8:00pm; Sun, 12:00pm to 6:00pm");
    expect(hoursSummary([0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: "00:00", closes: "24:00" })))).toBe("Mon to Sun, open all day");
  });

  it("checks what a business enters", () => {
    expect(checkHours(monToSat).ok).toBe(true);
    expect(checkHours([]).ok).toBe(false);
    expect(checkHours([{ weekday: 1, opens: "20:00", closes: "08:00" }]).ok).toBe(false);
    expect(checkHours([{ weekday: 1, opens: "8am", closes: "20:00" }]).ok).toBe(false);
    expect(checkHours([{ weekday: 1, opens: "00:00", closes: "24:00" }]).ok).toBe(true);
    expect(checkHours([{ weekday: 9, opens: "08:00", closes: "20:00" }]).ok).toBe(false);
  });
});
