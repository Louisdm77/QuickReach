"use client";

import { useActionState, useState } from "react";
import { clockText, type ShopHours, WEEKDAY_NAMES } from "@/modules/catalog";
import { Alert, SubmitButton } from "@/ui";
import type { FormState } from "../../_lib/form-state";

type Action = (prev: FormState, form: FormData) => Promise<FormState>;

// Every half hour; closing can also be midnight.
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);
const CLOSING = [...TIMES.slice(1), "24:00"];
const MONDAY_FIRST = [1, 2, 3, 4, 5, 6, 0];

const PRESETS: { label: string; days: number[]; opens: string; closes: string }[] = [
  { label: "Mon to Sat, 8am to 8pm", days: [1, 2, 3, 4, 5, 6], opens: "08:00", closes: "20:00" },
  { label: "Every day, 8am to 8pm", days: [0, 1, 2, 3, 4, 5, 6], opens: "08:00", closes: "20:00" },
  { label: "Every day, 24 hours", days: [0, 1, 2, 3, 4, 5, 6], opens: "00:00", closes: "24:00" },
];

/**
 * Opening hours in three taps: pick a ready-made choice, or tick the days and
 * choose one opening and one closing time. Customers can order only while open.
 */
export function HoursForm({ action, initial }: { action: Action; initial: ShopHours }) {
  const [state, formAction] = useActionState(action, {} as FormState);
  const [days, setDays] = useState<number[]>(initial.length > 0 ? initial.map((h) => h.weekday) : [1, 2, 3, 4, 5, 6]);
  const [opens, setOpens] = useState(initial[0]?.opens ?? "08:00");
  const [closes, setCloses] = useState(initial[0]?.closes ?? "20:00");
  const mixed = initial.some((h) => h.opens !== initial[0]?.opens || h.closes !== initial[0]?.closes);

  const toggle = (d: number) => setDays((list) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d]));
  const select = "min-h-12 rounded-[var(--radius-md)] border border-border bg-bg px-3 text-base outline-none focus:border-primary";

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {state.error && <Alert tone="danger">{state.error}</Alert>}
      {state.ok && state.message && <Alert tone="success">{state.message}</Alert>}
      {mixed && <Alert tone="info">Your days have different times. Saving here gives every ticked day the same times.</Alert>}

      <div className="flex flex-col gap-2">
        <span className="text-sm font-bold">Quick choice</span>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setDays(p.days);
                setOpens(p.opens);
                setCloses(p.closes);
              }}
              className="rounded-full border border-border bg-bg px-3 py-2 text-sm font-semibold hover:border-primary"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-bold">Days you&apos;re open</legend>
        <div className="flex flex-wrap gap-2">
          {MONDAY_FIRST.map((d) => {
            const on = days.includes(d);
            return (
              <label
                key={d}
                className={`flex min-h-11 min-w-12 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border px-3 text-sm font-bold ${on ? "border-primary bg-primary text-primary-fg" : "border-border bg-bg text-fg-muted"}`}
              >
                <input type="checkbox" name={`day${d}`} checked={on} onChange={() => toggle(d)} className="sr-only" />
                {WEEKDAY_NAMES[d]!.slice(0, 3)}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-bold">Opens</span>
          <select name="opens" value={opens} onChange={(e) => setOpens(e.target.value)} className={select}>
            {TIMES.map((t) => (
              <option key={t} value={t}>
                {t === "00:00" ? "midnight (start of day)" : clockText(t)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-bold">Closes</span>
          <select name="closes" value={closes} onChange={(e) => setCloses(e.target.value)} className={select}>
            {CLOSING.map((t) => (
              <option key={t} value={t}>
                {clockText(t)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <SubmitButton pendingLabel="Saving...">Save opening hours</SubmitButton>
    </form>
  );
}
