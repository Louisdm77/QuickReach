"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";

/**
 * Refresh customer data after the page has been backgrounded long enough
 * for mobile browsers to suspend it. Avoids polling while the person is active.
 */
export function ResumeRefresh() {
  const router = useRouter();
  const hiddenAt = useRef<number | null>(null);
  const lastRefreshAt = useRef(0);

  useEffect(() => {
    const markHidden = () => {
      if (hiddenAt.current === null) hiddenAt.current = Date.now();
    };

    const refreshIfStale = () => {
      if (document.visibilityState !== "visible") return;
      const since = hiddenAt.current;
      hiddenAt.current = null;
      if (since === null || Date.now() - since < 30_000) return;
      if (Date.now() - lastRefreshAt.current < 5_000) return;
      lastRefreshAt.current = Date.now();
      router.refresh();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") markHidden();
      else refreshIfStale();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) refreshIfStale();
    };

    if (document.visibilityState === "hidden") markHidden();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", markHidden);
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", refreshIfStale);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", markHidden);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", refreshIfStale);
    };
  }, [router]);

  return null;
}
