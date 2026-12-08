"use client";

import Script from "next/script";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  acceptDeliveryVoiceCallAction,
  declineDeliveryVoiceCallAction,
  endDeliveryVoiceCallAction,
  getDeliveryVoiceCallAction,
  getDeliveryVoiceTokenAction,
  startDeliveryVoiceCallAction,
} from "../_lib/delivery-voice-actions";

type CallState = {
  id: string;
  status: "ringing" | "accepted" | "declined" | "missed" | "ended";
  direction: "incoming" | "outgoing";
  otherParticipantName: string;
  expiresAt: Date;
};

type LiveKitRoom = {
  localParticipant: { setMicrophoneEnabled(enabled: boolean): Promise<void> };
  on(event: string, callback: (...args: unknown[]) => void): void;
  connect(url: string, token: string): Promise<void>;
  disconnect(): Promise<void>;
  startAudio(): Promise<void>;
};

type LiveKitSdk = {
  Room: new () => LiveKitRoom;
  RoomEvent: { TrackSubscribed: string; Disconnected: string; ParticipantConnected: string; ParticipantDisconnected: string };
};

declare global {
  interface Window {
    LivekitClient?: LiveKitSdk;
  }
}

export function DeliveryVoiceCallPanel({ reference, showIdle }: { reference: string; showIdle: boolean }) {
  const [sdkReady, setSdkReady] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [call, setCall] = useState<CallState | null>(null);
  const [connected, setConnected] = useState(false);
  const [participantJoined, setParticipantJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioNeedsTap, setAudioNeedsTap] = useState(false);
  const roomRef = useRef<LiveKitRoom | null>(null);
  const ringAudioRef = useRef<AudioContext | null>(null);
  const audioHostRef = useRef<HTMLDivElement>(null);
  const pollingRef = useRef(false);

  // Create/resume the ringtone audio context from a real user gesture. Browsers
  // otherwise block audio started later by background call polling.
  useEffect(() => {
    const unlock = () => {
      try {
        ringAudioRef.current ??= new window.AudioContext();
        if (ringAudioRef.current.state === "suspended") {
          void ringAudioRef.current.resume().catch(() => undefined);
        }
      } catch {
        // Visual incoming-call controls remain available if audio is unsupported.
      }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("touchstart", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchstart", unlock);
      void ringAudioRef.current?.close().catch(() => undefined);
      ringAudioRef.current = null;
    };
  }, []);

  const disconnectRoom = useCallback(async () => {
    const room = roomRef.current;
    roomRef.current = null;
    if (room) await room.disconnect().catch(() => undefined);
    if (audioHostRef.current) audioHostRef.current.replaceChildren();
    setConnected(false);
    setParticipantJoined(false);
    setMuted(false);
    setAudioNeedsTap(false);
  }, []);

  const connectRoom = useCallback(async (serverUrl: string, token: string) => {
    const sdk = window.LivekitClient;
    if (!sdk) throw new Error("The calling service is still loading. Please try again.");
    await disconnectRoom();
    const room = new sdk.Room();
    room.on(sdk.RoomEvent.TrackSubscribed, (trackValue: unknown) => {
      const audioTrack = trackValue as { kind?: string; attach?: () => HTMLMediaElement };
      if (audioTrack.kind !== "audio" || !audioTrack.attach || !audioHostRef.current) return;
      const element = audioTrack.attach();
      element.autoplay = true;
      element.setAttribute("playsinline", "true");
      audioHostRef.current.appendChild(element);
      void element.play().catch(() => setAudioNeedsTap(true));
    });
    room.on(sdk.RoomEvent.ParticipantConnected, () => setParticipantJoined(true));
    room.on(sdk.RoomEvent.ParticipantDisconnected, () => setParticipantJoined(false));
    room.on(sdk.RoomEvent.Disconnected, () => {
      roomRef.current = null;
      setConnected(false);
      setParticipantJoined(false);
    });
    roomRef.current = room;
    try {
      await room.connect(serverUrl, token);
      await room.localParticipant.setMicrophoneEnabled(true);
      setConnected(true);
    } catch (cause) {
      await disconnectRoom();
      throw cause;
    }
    setMuted(false);
  }, [disconnectRoom]);

  const refreshCall = useCallback(async () => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    try {
      const result = await getDeliveryVoiceCallAction(reference);
      if (result.error) { setError(result.error); return; }
      setError(null);
      if (result.call) {
        setCall(result.call as CallState);
        if (["ringing", "accepted"].includes(result.call.status)) setExpanded(true);
        if (["declined", "missed", "ended"].includes(result.call.status)) {
          await disconnectRoom();
        }
      } else {
        setCall(null);
        if (roomRef.current) await disconnectRoom();
      }
    } finally {
      pollingRef.current = false;
    }
  }, [reference, disconnectRoom]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      if (!active) return;
      await refreshCall();
    };
    void load();
    const timer = window.setInterval(() => { void load(); }, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
      void disconnectRoom();
    };
  }, [refreshCall, disconnectRoom]);

  async function requestMicrophone() {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser does not support microphone calling.");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
  }

  async function startCall() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestMicrophone();
      const result = await startDeliveryVoiceCallAction(reference);
      if (!result.ok) throw new Error(result.error);
      setExpanded(true);
      setCall({ id: result.callId, status: "ringing", direction: "outgoing", otherParticipantName: "the rider or sender", expiresAt: new Date(Date.now() + 35_000) });
      await connectRoom(result.serverUrl, result.token);
      await refreshCall();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start the call.");
    } finally {
      setBusy(false);
    }
  }

  async function acceptCall() {
    if (!call || busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestMicrophone();
      const result = await acceptDeliveryVoiceCallAction(reference, call.id);
      if (!result.ok) throw new Error(result.error);
      setCall((current) => current ? { ...current, status: "accepted" } : current);
      await connectRoom(result.serverUrl, result.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not answer the call.");
    } finally {
      setBusy(false);
    }
  }

  async function joinCall() {
    if (!call || busy) return;
    setBusy(true);
    setError(null);
    try {
      await requestMicrophone();
      const result = await getDeliveryVoiceTokenAction(reference, call.id);
      if (!result.ok) throw new Error(result.error);
      await connectRoom(result.serverUrl, result.token);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not connect to the call.");
    } finally {
      setBusy(false);
    }
  }

  async function finishCall(action: "decline" | "end") {
    if (!call || busy) return;
    setBusy(true);
    setError(null);
    try {
      if (action === "decline") await declineDeliveryVoiceCallAction(reference, call.id);
      else await endDeliveryVoiceCallAction(reference, call.id);
      await disconnectRoom();
      setCall(null);
      setExpanded(false);
    } catch {
      setError("Could not end the call. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function toggleMute() {
    const room = roomRef.current;
    if (!room) return;
    try {
      await room.localParticipant.setMicrophoneEnabled(muted);
      setMuted(!muted);
    } catch {
      setError("Your microphone could not be changed.");
    }
  }

  async function enableAudio() {
    try {
      await roomRef.current?.startAudio();
      setAudioNeedsTap(false);
    } catch {
      setError("Tap again to enable call audio.");
    }
  }

  const incoming = call?.direction === "incoming" && call.status === "ringing";
  const outgoing = call?.direction === "outgoing" && call.status === "ringing";
  const finished = call && ["declined", "missed", "ended"].includes(call.status);

  useEffect(() => {
    if (!incoming && !outgoing) return;
    let context = ringAudioRef.current;
    let ringTimer = 0;
    let vibrationTimer = 0;
    const ring = () => {
      try {
        context ??= new window.AudioContext();
        ringAudioRef.current = context;
        if (context.state === "suspended") void context.resume().catch(() => undefined);
        const now = context.currentTime;
        // A brighter, familiar two-tone phone ring with a stronger output level.
        const pattern = incoming
          ? [{ frequency: 1046, start: 0 }, { frequency: 784, start: 0.18 }, { frequency: 1046, start: 0.52 }]
          : [{ frequency: 660, start: 0 }, { frequency: 880, start: 0.2 }];
        pattern.forEach(({ frequency, start }) => {
          const oscillator = context!.createOscillator();
          const gain = context!.createGain();
          oscillator.frequency.value = frequency;
          oscillator.type = "triangle";
          gain.gain.setValueAtTime(0.0001, now + start);
          gain.gain.exponentialRampToValueAtTime(0.5, now + start + 0.025);
          gain.gain.setValueAtTime(0.5, now + start + 0.22);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + start + 0.32);
          oscillator.connect(gain);
          gain.connect(context!.destination);
          oscillator.start(now + start);
          oscillator.stop(now + start + 0.34);
        });
      } catch { /* Browser audio can be blocked until the user interacts with the page. */ }
    };
    ring();
    ringTimer = window.setInterval(ring, incoming ? 1900 : 2500);
    if (incoming && "vibrate" in navigator) {
      navigator.vibrate([500, 160, 500, 160, 500]);
      vibrationTimer = window.setInterval(() => navigator.vibrate([500, 160, 500, 160, 500]), 2400);
    }
    return () => {
      window.clearInterval(ringTimer);
      window.clearInterval(vibrationTimer);
      if ("vibrate" in navigator) navigator.vibrate(0);
    };
  }, [incoming, outgoing]);

  if (!call && !showIdle) return null;

  return (
    <>
      <Script
        src="https://cdn.jsdelivr.net/npm/livekit-client@2.26.2/dist/livekit-client.umd.min.js"
        strategy="afterInteractive"
        onReady={() => setSdkReady(Boolean(window.LivekitClient))}
      />
      <div ref={audioHostRef} className="hidden" aria-hidden="true" />
      {!expanded ? (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={incoming ? "Open incoming call controls" : connected ? "Open active call controls" : "Open voice call"}
          className="fixed bottom-24 right-3 z-50 flex h-14 w-14 items-center justify-center rounded-full border-2 border-bg bg-success text-white shadow-lg ring-1 ring-border transition hover:scale-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-success"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.4 19.4 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7l.5 2.8a2 2 0 0 1-.6 1.9L7.7 9.7a16 16 0 0 0 6.6 6.6l1.3-1.3a2 2 0 0 1 1.9-.6l2.8.5a2 2 0 0 1 1.7 2Z" />
          </svg>
          {(incoming || outgoing || connected) && <span className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full border-2 border-bg bg-danger" />}
        </button>
      ) : (
        <section className="fixed bottom-40 right-3 z-50 flex w-[min(92vw,21rem)] flex-col gap-3 rounded-2xl border border-border bg-bg p-4 shadow-2xl" aria-label="Delivery voice call">
          <header className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Voice call</h2>
              <p className="text-xs text-fg-muted">Call the other person privately inside Deliverr.</p>
            </div>
            <button type="button" onClick={() => setExpanded(false)} aria-label="Minimise call controls" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-lg text-fg-muted hover:bg-surface">−</button>
          </header>
          {incoming && (
            <div className="flex flex-col gap-2 rounded-[var(--radius-md)] bg-surface p-3">
              <p className="font-semibold">Incoming call from {call.otherParticipantName}</p>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => void acceptCall()} disabled={busy || !sdkReady} className="rounded-[var(--radius-md)] bg-primary px-3 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">{busy ? "Connecting..." : "Answer"}</button>
                <button type="button" onClick={() => void finishCall("decline")} disabled={busy} className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm font-semibold disabled:opacity-50">Decline</button>
              </div>
            </div>
          )}
          {outgoing && <div className="flex items-center justify-between gap-2 rounded-[var(--radius-md)] bg-surface p-3"><p className="text-sm">Calling {call.otherParticipantName}… Waiting for them to answer.</p><button type="button" onClick={() => void finishCall("end")} disabled={busy} className="shrink-0 rounded-[var(--radius-md)] border border-border px-3 py-2 text-xs">Cancel</button></div>}
          {connected && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-sm font-semibold text-success">{participantJoined ? "Call connected" : "Waiting for the other person…"}</span>
              <button type="button" onClick={() => void toggleMute()} className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">{muted ? "Unmute" : "Mute"}</button>
              <button type="button" onClick={() => void finishCall("end")} disabled={busy} className="rounded-[var(--radius-md)] bg-danger px-3 py-2 text-sm font-semibold text-white">End call</button>
            </div>
          )}
          {call?.status === "accepted" && !connected && !incoming && (
            <div className="flex flex-col gap-2 rounded-[var(--radius-md)] bg-surface p-3">
              <p className="text-sm">The call has been answered.</p>
              <button type="button" onClick={() => void joinCall()} disabled={busy || !sdkReady} className="rounded-[var(--radius-md)] bg-primary px-3 py-2 text-sm font-semibold text-primary-fg disabled:opacity-50">{busy ? "Connecting..." : "Join call"}</button>
            </div>
          )}
          {finished && <div className="flex flex-col gap-2"><p className="text-sm text-fg-muted">{call.status === "missed" ? "The call was not answered." : call.status === "ended" ? "The call has ended." : "The call was declined."}</p><button type="button" onClick={() => void startCall()} className="self-start rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">Call again</button></div>}
          {!call && (
            <button type="button" onClick={() => void startCall()} disabled={busy || !sdkReady} className="rounded-[var(--radius-md)] bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">
              {busy ? "Starting call..." : "Call"}
            </button>
          )}
          {audioNeedsTap && <button type="button" onClick={() => void enableAudio()} className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">Tap to hear call audio</button>}
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          {!sdkReady && <p className="text-xs text-fg-muted">Loading calling service…</p>}
        </section>
      )}
    </>
  );
}
