"use client";

import { useEffect } from "react";

/**
 * Opens the page at the top. Some phones kept the scroll position of the page
 * before (or of the form's hidden steps), so the screen looked blank until you
 * scrolled up.
 */
export function ScrollToTop() {
  useEffect(() => {
    if (window.scrollY > 0) window.scrollTo(0, 0);
    // Once more after the maps have laid themselves out.
    const id = window.setTimeout(() => {
      if (window.scrollY > 0 && !document.activeElement?.closest("input, textarea, select")) window.scrollTo(0, 0);
    }, 400);
    return () => window.clearTimeout(id);
  }, []);
  return null;
}
