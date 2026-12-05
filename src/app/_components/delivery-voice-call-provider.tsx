"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DeliveryVoiceCallPanel } from "./delivery-voice-call";

type DeliveryVoiceCallContextValue = {
  register: (reference: string) => void;
  hide: () => void;
};
const DeliveryVoiceCallContext = createContext<DeliveryVoiceCallContextValue | null>(null);
const STORAGE_KEY = "deliverr.activeDeliveryVoiceReference";

export function DeliveryVoiceCallProvider({ children }: { children: React.ReactNode }) {
  const [reference, setReference] = useState<string | null>(null);
  const [showIdle, setShowIdle] = useState(false);

  useEffect(() => {
    const saved = window.sessionStorage.getItem(STORAGE_KEY);
    if (saved) queueMicrotask(() => setReference(saved));
  }, []);

  const register = useCallback((nextReference: string) => {
    window.sessionStorage.setItem(STORAGE_KEY, nextReference);
    setReference(nextReference);
    setShowIdle(true);
  }, []);
  const hide = useCallback(() => setShowIdle(false), []);
  const value = useMemo(() => ({ register, hide }), [register, hide]);

  return (
    <DeliveryVoiceCallContext.Provider value={value}>
      {children}
      {reference && <DeliveryVoiceCallPanel reference={reference} showIdle={showIdle} />}
    </DeliveryVoiceCallContext.Provider>
  );
}

export function DeliveryVoiceCall({ reference }: { reference: string }) {
  const context = useContext(DeliveryVoiceCallContext);
  useEffect(() => {
    context?.register(reference);
    return () => context?.hide();
  }, [context, reference]);
  return null;
}
