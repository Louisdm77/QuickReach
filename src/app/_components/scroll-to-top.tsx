"use client";

import { useEffect } from "react";
import { appScrollTop, scrollAppToTop } from "./scroll";

/**
 * Opens the page at the top. Some phones kept the scroll position of the page
 * before (or of the form's hidden steps), so the screen looked blank until you
 * scrolled up.
 */
export function ScrollToTop() {
  useEffect(() => {
    if (appScrollTop() > 0) scrollAppToTop();
    // Once more after the maps have laid themselves out.
    const id = window.setTimeout(() => {
      if (appScrollTop() > 0 && !document.activeElement?.closest("input, textarea, select")) scrollAppToTop();
    }, 400);
    return () => window.clearTimeout(id);
  }, []);
  return null;
}
