"use client";

import { useActionState, useState } from "react";
import { Alert, SubmitButton } from "@/ui";
import type { AnnouncementState } from "./actions";

type Action = (prev: AnnouncementState, form: FormData) => Promise<AnnouncementState>;
const field = "rounded-[var(--radius-md)] border border-border bg-bg px-3 py-2 text-sm outline-none focus:border-primary";

/** Write an announcement, see how many people it reaches, then send it. */
export function AnnouncementForm({
  preview,
  send,
  audiences,
  cities,
  allCities,
}: {
  preview: Action;
  send: Action;
  audiences: { value: string; label: string }[];
  cities: { id: string; name: string }[];
  allCities: boolean;
}) {
  const [checked, checkAction] = useActionState(preview, {} as AnnouncementState);
  const [result, sendAction] = useActionState(send, {} as AnnouncementState);
  const [round, setRound] = useState(0);
  const v = checked.values;

  if (result.sent) {
    return (
      <div className="flex flex-col gap-2">
        <Alert tone="success">
          Done.
          {result.sent.banner ? " The banner is showing in the app now, until you turn it off below." : ""}
          {result.sent.reachable > 0 ? ` ${result.sent.reachable} people with notifications on will get it in the next few minutes.` : ""}
        </Alert>
        <button type="button" className="self-start text-sm font-semibold text-primary" onClick={() => window.location.reload()}>
          Write another
        </button>
      </div>
    );
  }

  if (checked.preview && v && round === 0) {
    const label = audiences.find((a) => a.value === v.audience)?.label ?? v.audience;
    const city = cities.find((c) => c.id === v.cityId)?.name;
    return (
      <form action={sendAction} className="flex flex-col gap-3">
        {result.error && <Alert tone="danger">{result.error}</Alert>}
        {(["audience", "cityId", "title", "body", "push", "banner"] as const).map((k) => (
          <input key={k} type="hidden" name={k} value={v[k]} />
        ))}
        <div className="rounded-[var(--radius-md)] border border-border p-3 text-sm">
          <p className="font-semibold">{v.title}</p>
          <p className="whitespace-pre-wrap">{v.body}</p>
        </div>
        <p className="text-sm">
          To: <strong>{label}</strong> {city ? `in ${city}` : "in every city"} · {checked.preview.people} people.
        </p>
        <ul className="list-disc pl-5 text-sm">
          {v.push === "on" && (
            <li>
              Phone notification: <strong>{checked.preview.reachable}</strong> of them have notifications on and will get it.
            </li>
          )}
          {v.banner === "on" && <li>Banner scrolling across the top of the app until you turn it off.</li>}
        </ul>
        <div className="flex flex-wrap gap-2">
          <div className="w-48">
            <SubmitButton pendingLabel="Sending...">Send it now</SubmitButton>
          </div>
          <button type="button" className="text-sm font-semibold text-primary" onClick={() => setRound(1)}>
            Change it
          </button>
        </div>
      </form>
    );
  }

  return (
    <form
      action={(form) => {
        setRound(0);
        checkAction(form);
      }}
      className="grid gap-3 sm:grid-cols-2"
      noValidate
    >
      {checked.error && <div className="sm:col-span-2"><Alert tone="danger">{checked.error}</Alert></div>}
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Who</span>
        <select name="audience" defaultValue={v?.audience ?? "riders"} className={field}>
          {audiences.map((a) => (
            <option key={a.value} value={a.value}>
              {a.label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-semibold">Where</span>
        <select name="cityId" defaultValue={v?.cityId ?? (allCities ? "" : cities[0]?.id ?? "")} className={field}>
          {allCities && <option value="">Every city</option>}
          {cities.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        <span className="font-semibold">Title (up to 60 characters)</span>
        <input name="title" maxLength={60} defaultValue={v?.title} placeholder="Heavy rain in Ibadan today" className={field} />
      </label>
      <label className="flex flex-col gap-1 text-sm sm:col-span-2">
        <span className="font-semibold">Message (up to 240 characters)</span>
        <textarea name="body" maxLength={240} rows={3} defaultValue={v?.body} placeholder="Ride carefully. Deliveries may take longer, so customers have been told to expect delays." className={field} />
      </label>
      <fieldset className="flex flex-col gap-2 text-sm sm:col-span-2">
        <legend className="mb-1 font-semibold">How</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="push" defaultChecked={v ? v.push === "on" : true} className="h-4 w-4" />
          Phone notification (once)
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="banner" defaultChecked={v ? v.banner === "on" : false} className="h-4 w-4" />
          Banner in the app, scrolling across the top until you turn it off
        </label>
      </fieldset>
      <div className="sm:col-span-2 sm:w-64">
        <SubmitButton pendingLabel="Checking...">Check who gets it</SubmitButton>
      </div>
    </form>
  );
}
