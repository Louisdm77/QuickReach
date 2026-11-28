"use client";

import type { Route } from "next";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { checkNewOrdersAction } from "../order-actions";

/** How often an open business page checks for new orders. */
export const CHECK_EVERY_SECONDS = 20;

/**
 * Keeps a business that has the app open up to date about new shop orders,
 * on every business tab: every 20 seconds (and when the app comes back to
 * the front) it checks for paid orders waiting to be accepted. If the number
 * changed, the page refreshes so "Orders (n)" is right; if a new one arrived,
 * a banner pops up with a short sound and a vibration where the phone allows.
 *
 * Without this the tab number was worked out only when the business area was
 * first opened, so a new order showed nowhere until the page was reloaded.
 * Phone notifications (for when the app is closed) are separate.
 */
export function NewOrderWatcher({ organizationId, slug, count, newestAt }: { organizationId: string; slug: string; count: number; newestAt: string | null }) {
  const router = useRouter();
  const shown = useRef(count); // the number the tab shows now
  // When the newest order already known about was placed: only orders placed after it are new.
  // (Not its reference: accepting the newest makes an older one "newest", which isn't new.)
  const seenAt = useRef<number>(newestAt ? Date.parse(newestAt) : 0);
  const busy = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const [alert, setAlert] = useState<string | null>(null);

  useEffect(() => {
    shown.current = count;
  }, [count]);

  useEffect(() => {
    // Browsers only allow sound after the person has touched the page: get ready on the first touch.
    const unlock = () => {
      try {
        audio.current ??= new AudioContext();
        void audio.current.resume().catch(() => undefined);
      } catch {
        // no sound on this browser
      }
    };
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    const ding = () => {
      const ctx = audio.current;
      if (ctx && ctx.state === "running") {
        [0, 0.18].forEach((at, i) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.frequency.value = i === 0 ? 880 : 1175;
          gain.gain.setValueAtTime(0.0001, ctx.currentTime + at);
          gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + at + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + 0.16);
          osc.connect(gain).connect(ctx.destination);
          osc.start(ctx.currentTime + at);
          osc.stop(ctx.currentTime + at + 0.17);
        });
      }
      try {
        navigator.vibrate?.([200, 100, 200]);
      } catch {
        // not allowed: fine
      }
    };

    const check = async () => {
      // One check at a time, and only while the page is on screen.
      if (busy.current || document.visibilityState !== "visible") return;
      busy.current = true;
      try {
        const result = await checkNewOrdersAction(organizationId);
        if (!result) return;
        const at = result.newestAt ? Date.parse(result.newestAt) : 0;
        if (result.newest && at > seenAt.current) {
          seenAt.current = at;
          setAlert(result.newest);
          ding();
        }
        if (result.count !== shown.current) {
          shown.current = result.count;
          router.refresh();
        }
      } catch {
        // offline or the server is busy: try again next time
      } finally {
        busy.current = false;
      }
    };

    const id = window.setInterval(() => void check(), CHECK_EVERY_SECONDS * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [organizationId, router]);

  if (!alert) return null;
  return <NewOrderBanner reference={alert} slug={slug} onClose={() => setAlert(null)} />;
}

/** The pop-up for a new paid order, above the bottom tabs on phones. */
export function NewOrderBanner({ reference, slug, onClose }: { reference: string; slug: string; onClose: () => void }) {
  return (
    <div role="alert" className="fixed inset-x-3 bottom-24 z-30 mx-auto flex max-w-md items-center gap-3 rounded-[var(--radius-lg)] bg-primary p-4 text-white shadow-lg lg:bottom-6">
      <Link href={`/business/${slug}/orders` as Route} onClick={onClose} className="flex min-w-0 flex-1 flex-col">
        <span className="font-extrabold">New order {reference}</span>
        <span className="text-sm opacity-90">A customer has paid. Tap to accept it.</span>
      </Link>
      <button type="button" onClick={onClose} aria-label="Close" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xl hover:bg-white/15">
        ×
      </button>
    </div>
  );
}
