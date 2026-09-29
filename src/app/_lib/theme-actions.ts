"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { THEME_COOKIE, themeFrom } from "./theme";

/** Light, dark, or follow the phone. Saved on this device for a year. */
export async function setThemeAction(form: FormData): Promise<void> {
  const theme = themeFrom(form.get("theme"));
  const jar = await cookies();
  if (theme === "auto") jar.delete(THEME_COOKIE);
  else jar.set(THEME_COOKIE, theme, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", secure: process.env.NODE_ENV === "production", httpOnly: true });
  revalidatePath("/", "layout");
}
