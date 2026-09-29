import type { Person } from "@/modules/operations/server";
import { PERSON_ROLES } from "@/modules/operations/server";
import { formatPhoneNational } from "@/platform/phone";

const DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit" });

/** One spreadsheet cell: quoted, and made safe so a spreadsheet never runs it as a formula. */
function cell(value: string | number | null): string {
  let text = value === null ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** The people list as CSV (opens in Excel and Google Sheets; the first bytes tell Excel it's UTF-8). */
export function peopleCsv(people: Person[]): string {
  const header = ["Name", "Email", "Phone", "Account type", "Business / rider status / staff role", "Status", "Joined", "Home address", "Shop orders", "Packages sent", "Deliveries"];
  const lines = people.map((p) =>
    [
      p.name,
      p.email,
      p.phone ? formatPhoneNational(p.phone) : null,
      PERSON_ROLES[p.role],
      p.detail,
      p.status,
      DATE.format(p.joinedAt),
      p.address,
      p.orders,
      p.sends,
      p.deliveries,
    ]
      .map(cell)
      .join(","),
  );
  return `﻿${[header.map(cell).join(","), ...lines].join("\r\n")}\r\n`;
}
