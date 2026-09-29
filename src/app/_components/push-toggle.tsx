"use client";

import { useEffect, useState } from "react";
import { removePushAction, savePushAction } from "../_lib/push-actions";

type State = "checking" | "unsupported" | "install" | "denied" | "off" | "on" | "working";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const padded = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function isIos(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function installedAsApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/**
 * "Turn on notifications" for this phone or computer.
 * `banner` shows only while notifications are off (a prompt on busy pages);
 * `full` is the Account page switch.
 */
export function PushToggle({ publicKey, variant, reason }: { publicKey: string; variant: "banner" | "full"; reason: string }) {
  const [state, setState] = useState<State>("checking");
  const [problem, setProblem] = useState<string | null>(null);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      let next: State;
      if (!supported) next = isIos() && !installedAsApp() ? "install" : "unsupported";
      else if (Notification.permission === "denied") next = "denied";
      else {
        const sub = await currentSubscription().catch(() => null);
        next = sub && Notification.permission === "granted" ? "on" : "off";
        // Keep the server's copy fresh (the browser may have renewed it).
        if (sub && next === "on") void savePushAction(sub.toJSON());
      }
      if (!cancelled) setState(next);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function turnOn() {
    setProblem(null);
    setState("working");
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
      await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) }));
      const saved = await savePushAction(sub.toJSON());
      if (!saved.ok) throw new Error("not saved");
      setState("on");
    } catch {
      setProblem("Couldn't turn on notifications. Check your connection and try again.");
      setState("off");
    }
  }

  async function turnOff() {
    setState("working");
    try {
      const sub = await currentSubscription();
      if (sub) {
        await removePushAction(sub.endpoint);
        await sub.unsubscribe();
      }
      setState("off");
    } catch {
      setState("on");
    }
  }

  if (variant === "banner") {
    if (hidden || !["off", "install", "working"].includes(state)) return null;
    return (
      <div className="flex items-start gap-3 rounded-[var(--radius-lg)] border border-accent bg-accent-soft p-4">
        <BellIcon />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="font-bold">Get alerts on this phone</p>
          <p className="text-sm text-fg-muted">{state === "install" ? INSTALL_HELP : reason}</p>
          {problem && <p className="text-sm text-danger">{problem}</p>}
          <div className="flex flex-wrap gap-2">
            {state !== "install" && (
              <button type="button" onClick={turnOn} disabled={state === "working"} className="min-h-11 rounded-[var(--radius-md)] bg-primary px-4 text-sm font-bold text-primary-fg disabled:opacity-60">
                {state === "working" ? "Turning on..." : "Turn on notifications"}
              </button>
            )}
            <button type="button" onClick={() => setHidden(true)} className="min-h-11 px-2 text-sm font-bold text-fg-muted">
              Not now
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-fg-muted">{reason}</p>
      {state === "checking" && <p className="text-sm text-fg-muted">Checking this device...</p>}
      {state === "unsupported" && <p className="text-sm">This browser can&apos;t show notifications. Try Chrome on your phone.</p>}
      {state === "install" && <p className="text-sm">{INSTALL_HELP}</p>}
      {state === "denied" && (
        <p className="text-sm">
          Notifications are blocked for QuickReach on this device. Allow them in your browser&apos;s site settings (tap the icon beside the web address), then come back.
        </p>
      )}
      {problem && <p className="text-sm text-danger">{problem}</p>}
      {(state === "off" || state === "working" || state === "on") && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-sm font-bold">{state === "on" ? "On for this device" : state === "working" ? "One moment..." : "Off on this device"}</span>
          {state === "on" ? (
            <button type="button" onClick={turnOff} className="min-h-11 rounded-[var(--radius-md)] border-2 border-border px-4 text-sm font-bold">
              Turn off
            </button>
          ) : (
            <button type="button" onClick={turnOn} disabled={state === "working"} className="min-h-11 rounded-[var(--radius-md)] bg-primary px-4 text-sm font-bold text-primary-fg disabled:opacity-60">
              Turn on notifications
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const INSTALL_HELP = "On iPhone, first add QuickReach to your Home Screen (tap Share, then \"Add to Home Screen\"), open it from there, and turn notifications on.";

function BellIcon() {
  return (
    <svg viewBox="0 0 24 24" className="mt-0.5 h-6 w-6 shrink-0 fill-none stroke-current text-accent-fg" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15ZM10 20a2 2 0 0 0 4 0" />
    </svg>
  );
}
