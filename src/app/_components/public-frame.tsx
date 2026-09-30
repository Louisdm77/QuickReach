import { Logo } from "@/ui";

/** The simple frame for pages anyone can open without signing in (profile links). */
export function PublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col bg-surface">
      <header className="border-b border-border bg-bg">
        <div className="mx-auto flex w-full max-w-xl items-center px-4 py-2.5">
          <Logo href="/" />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 pb-8 pt-5">{children}</main>
    </div>
  );
}

export function VerifiedBadge({ yes, label }: { yes: boolean; label?: string }) {
  return yes ? (
    <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-primary-soft px-3 py-1 text-sm font-bold text-primary">
      <svg viewBox="0 0 24 24" className="h-4 w-4 fill-none stroke-current" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m5 12 5 5 9-10" />
      </svg>
      {label ?? "Verified by QuickReach"}
    </span>
  ) : (
    <span className="inline-flex w-fit rounded-full bg-danger px-3 py-1 text-sm font-bold text-white">{label ?? "Not verified"}</span>
  );
}
