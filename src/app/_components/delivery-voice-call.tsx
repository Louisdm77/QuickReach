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
  const [call, setCall] = useState<CallState | null>(null);
  const [connected, setConnected] = useState(false);
  const [participantJoined, setParticipantJoined] = useState(false);
  const [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [audioNeedsTap, setAudioNeedsTap] = useState(false);
  const roomRef = useRef<LiveKitRoom | null>(null);
  const audioHostRef = useRef<HTMLDivElement>(null);
  const pollingRef = useRef(false);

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
  const finished = call && ["declined", "missed"].includes(call.status);

  useEffect(() => {
    if (!incoming && !outgoing) return;
    let context: AudioContext | null = null;
    let ringTimer = 0;
    let vibrationTimer = 0;
    const ring = () => {
      try {
        context ??= new window.AudioContext();
        if (context.state === "suspended") void context.resume();
        const now = context.currentTime;
        const frequencies = incoming ? [880, 660] : [440, 480];
        frequencies.forEach((frequency, index) => {
          const oscillator = context!.createOscillator();
          const gain = context!.createGain();
          oscillator.frequency.value = frequency;
          oscillator.type = "sine";
          gain.gain.setValueAtTime(0.0001, now + index * 0.22);
          gain.gain.exponentialRampToValueAtTime(0.12, now + index * 0.22 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.22 + 0.28);
          oscillator.connect(gain); gain.connect(context!.destination);
          oscillator.start(now + index * 0.22); oscillator.stop(now + index * 0.22 + 0.3);
        });
      } catch { /* Audio may be blocked until the user interacts with the page. */ }
    };
    ring();
    ringTimer = window.setInterval(ring, incoming ? 1800 : 2400);
    if (incoming && "vibrate" in navigator) {
      navigator.vibrate([350, 180, 350]);
      vibrationTimer = window.setInterval(() => navigator.vibrate([350, 180, 350]), 2200);
    }
    return () => {
      window.clearInterval(ringTimer);
      window.clearInterval(vibrationTimer);
      if ("vibrate" in navigator) navigator.vibrate(0);
      void context?.close().catch(() => undefined);
    };
  }, [incoming, outgoing]);

  if (!call && !showIdle) return null;

  return (
    <section className="fixed bottom-24 right-3 z-40 flex w-[min(92vw,24rem)] flex-col gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4 shadow-xl" aria-label="Delivery voice call">
      <Script
        src="https://cdn.jsdelivr.net/npm/livekit-client@2.26.2/dist/livekit-client.umd.min.js"
        strategy="afterInteractive"
        onReady={() => setSdkReady(Boolean(window.LivekitClient))}
      />
      <div>
        <h2 className="font-semibold">Voice call</h2>
        <p className="text-xs text-fg-muted">Call the other person inside Deliverr without sharing phone numbers.</p>
      </div>
      <div ref={audioHostRef} className="hidden" aria-hidden="true" />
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
      {finished && <div className="flex flex-col gap-2"><p className="text-sm text-fg-muted">{call.status === "missed" ? "The call was not answered." : "The call was declined."}</p><button type="button" onClick={() => void startCall()} className="self-start rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">Call again</button></div>}
      {!call && (
        <button type="button" onClick={() => void startCall()} disabled={busy || !sdkReady} className="rounded-[var(--radius-md)] bg-primary px-4 py-3 text-sm font-semibold text-primary-fg disabled:opacity-50">
          {busy ? "Starting call..." : "Call"}
        </button>
      )}
      {audioNeedsTap && <button type="button" onClick={() => void enableAudio()} className="rounded-[var(--radius-md)] border border-border px-3 py-2 text-sm">Tap to hear call audio</button>}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {!sdkReady && <p className="text-xs text-fg-muted">Loading calling service…</p>}
    </section>
  );
}
