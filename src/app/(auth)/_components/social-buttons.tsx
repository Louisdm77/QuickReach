import type { Route } from "next";
import { enabledOAuthProviders, type OAuthProvider } from "@/platform/supabase";

const LABEL: Record<OAuthProvider, string> = { google: "Continue with Google", apple: "Continue with Apple" };
const STYLE: Record<OAuthProvider, string> = {
  google: "border border-border bg-bg text-fg hover:bg-surface",
  apple: "bg-fg text-bg hover:opacity-90",
};

/** Google / Apple buttons, shown only for providers switched on in Supabase. */
export async function SocialButtons({
  next,
  dividerLabel = "or use your email",
}: {
  next: string;
  dividerLabel?: string;
}) {
  const providers = await enabledOAuthProviders();
  if (providers.length === 0) return null;
  return (
    <div className="flex flex-col gap-3">
      {providers.map((p) => (
        <a
          key={p}
          href={`/auth/oauth/${p}?next=${encodeURIComponent(next)}` as Route}
          className={`inline-flex min-h-12 items-center justify-center rounded-[var(--radius-md)] px-4 text-base font-semibold ${STYLE[p]}`}
        >
          {LABEL[p]}
        </a>
      ))}
      <div className="flex items-center gap-3 text-sm text-fg-muted" role="separator">
        <span className="h-px flex-1 bg-border" />
        {dividerLabel}
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
