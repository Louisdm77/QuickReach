import Link from "next/link";

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-[var(--radius-lg)] border border-border bg-bg p-5 ${className}`}>{children}</section>;
}

/** Centered single-column layout for sign-in and account setup screens (mobile first). */
export function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-10">
      <div className="flex flex-col gap-2">
        <Link href="/" className="text-sm font-semibold uppercase tracking-wide text-primary">
          QuickReach
        </Link>
        <h1 className="text-2xl font-bold">{title}</h1>
        {subtitle && <p className="text-fg-muted">{subtitle}</p>}
      </div>
      {children}
    </main>
  );
}
