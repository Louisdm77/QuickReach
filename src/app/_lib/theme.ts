/** Each person's choice of light or dark (kept on their device), or follow the phone. */
export const THEME_COOKIE = "qr-theme";
export type Theme = "auto" | "light" | "dark";
export const themeFrom = (v: unknown): Theme => (v === "light" || v === "dark" ? v : "auto");
