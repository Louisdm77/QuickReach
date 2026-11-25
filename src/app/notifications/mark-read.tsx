"use client";

import { useEffect } from "react";
import { markNotificationsReadAction } from "./actions";

/** Marks the list as read once it has been shown (the unread ones stay highlighted until the next visit). */
export function MarkRead({ when }: { when: boolean }) {
  useEffect(() => {
    if (when) void markNotificationsReadAction().catch(() => undefined);
  }, [when]);
  return null;
}
