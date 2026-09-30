import { NextResponse } from "next/server";
import { db } from "@/platform/db";
import { logger } from "@/platform/logging";

export const dynamic = "force-dynamic";

const KEY = "debug.client_errors";
const KEEP = 15;
const log = logger.child({ module: "client-error" });

function clean(value: unknown, max: number): string {
  return typeof value === "string"
    ? value
        .replace(/[^\S ]+/g, " ")
        // No personal details: email addresses and long numbers (phones, codes) are hidden.
        .replace(/[^\s@]+@[^\s@]+/g, "[email]")
        .replace(/\d{6,}/g, "[number]")
        .slice(0, max)
    : "";
}

/** Only the area of the app, never ids or references from the address. */
function area(path: unknown): string {
  if (typeof path !== "string" || !path.startsWith("/")) return "";
  const [first = "", second = ""] = path.split("/").filter(Boolean);
  const known = new Set(["orders", "products", "money", "branches", "deliveries", "support", "people", "reviews", "payouts", "new"]);
  return `/${first}${second ? (known.has(second) ? `/${second}` : "/…") : ""}`.slice(0, 60);
}

/**
 * POST /api/client-error: the error screen reports errors that happened in
 * the phone's browser (they never reach the server logs otherwise). The last
 * few are kept so /api/health can show them. No sign-in needed; only a short
 * cleaned-up message and the app area are kept.
 */
export async function POST(request: Request) {
  const text = await request.text().catch(() => "");
  if (text.length > 4000) return new NextResponse(null, { status: 413 });
  let body: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
  } catch {
    return new NextResponse(null, { status: 400 });
  }
  const entry = {
    at: new Date().toISOString(),
    name: clean(body.name, 60),
    message: clean(body.message, 300),
    digest: clean(body.digest, 40) || null,
    area: area(body.path),
    browser: clean(request.headers.get("user-agent"), 160),
  };
  log.warn(entry, "error screen shown");
  const sql = db();
  await sql`
    insert into platform.settings (key, value) values (${KEY}, jsonb_build_array(${sql.json(entry)}::jsonb))
    on conflict (key) do update set updated_at = now(), value = (
      select coalesce(jsonb_agg(e order by n), '[]'::jsonb)
      from jsonb_array_elements(jsonb_build_array(${sql.json(entry)}::jsonb) || platform.settings.value) with ordinality as t(e, n)
      where n <= ${KEEP})`.catch((error: unknown) => log.warn({ err: error }, "could not keep the client error"));
  return new NextResponse(null, { status: 204 });
}
