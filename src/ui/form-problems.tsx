"use client";

import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";

/** Things in a form that need fixing: invalid fields (inputs, selects, the map pin) and error messages. */
const PROBLEMS = '[aria-invalid="true"], [data-invalid="true"], [role="alert"]';
/** Leaves room for the sticky header when jumping to a problem. */
const HEADER_ROOM_PX = 110;

function isShown(el: Element): boolean {
  return el.getClientRects().length > 0 && !el.closest("[inert]") && !el.closest('[aria-hidden="true"]');
}

export function problemMessage(fields: number, messages: number): string | null {
  if (fields === 1) return "1 thing above needs fixing. It is marked in red.";
  if (fields > 1) return `${fields} things above need fixing. They are marked in red.`;
  if (messages > 0) return "Please read the message above.";
  return null;
}

/**
 * Goes inside a form, next to its button. When the form comes back from the
 * server with something wrong, the screen jumps to the first problem (which
 * may be far above the button, for example a missing map pin) and a short
 * line here says how many things need fixing. Without this a failed submit
 * looked like nothing happened, because the errors were off screen.
 */
export function FormProblems() {
  const { pending } = useFormStatus();
  const anchor = useRef<HTMLParagraphElement>(null);
  const submitted = useRef(false);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (pending) {
      submitted.current = true;
      return;
    }
    if (!submitted.current) return;
    submitted.current = false;
    // Wait for the answer to be drawn (and, in step-by-step forms, for the
    // step with the problem to open) before looking for problems.
    const timer = window.setTimeout(() => {
      const form = anchor.current?.closest("form");
      if (!form) return;
      const found = [...form.querySelectorAll(PROBLEMS)].filter(isShown);
      const fields = found.filter((el) => el.getAttribute("role") !== "alert" && !el.closest('[role="alert"]'));
      const messages = found.length - fields.length;
      setMessage(problemMessage(fields.length, messages));
      const first = found[0];
      if (!(first instanceof HTMLElement)) return;
      if (first.matches("input, select, textarea")) first.focus({ preventScroll: true });
      // Jump without smooth scrolling: phones sometimes skip smooth scrolls.
      window.scrollTo({ top: Math.max(0, first.getBoundingClientRect().top + window.scrollY - HEADER_ROOM_PX) });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const shown = pending ? null : message;
  return (
    <p ref={anchor} role="status" aria-live="polite" className={shown ? "text-sm font-bold text-danger" : "sr-only"}>
      {shown}
    </p>
  );
}
