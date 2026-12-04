import type { Metadata, Route } from "next";
import Link from "next/link";
import { getActor } from "@/modules/identity/server";
import { platformCityScope } from "@/modules/access";
import { countPeople, countPeopleStatuses, listPeople, PERSON_ROLES, type PersonRole, type PersonStatus } from "@/modules/operations/server";
import { formatPhoneNational } from "@/platform/phone";
import { buttonClasses, Card } from "@/ui";
import { setAccountStatusAction } from "./actions";
import { AccountStatusForm } from "./account-status-form";

export const metadata: Metadata = { title: "People" };

const DATE = new Intl.DateTimeFormat("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric" });
const ROLE_ORDER: PersonRole[] = ["customer", "business", "rider", "staff", "none"];
const ROLE_STYLE: Record<PersonRole, string> = {
  customer: "bg-accent-soft text-accent-fg",
  business: "bg-primary-soft text-primary",
  rider: "bg-accent text-accent-fg",
  staff: "bg-fg text-bg",
  none: "bg-surface text-fg-muted",
};

function link(params: { q?: string; role?: PersonRole | null; status?: PersonStatus | null; page?: number }): Route {
  const s = new URLSearchParams();
  if (params.q) s.set("q", params.q);
  if (params.role) s.set("role", params.role);
  if (params.status) s.set("status", params.status);
  if (params.page && params.page > 1) s.set("page", String(params.page));
  const qs = s.toString();
  return (qs ? `/ops/people?${qs}` : "/ops/people") as Route;
}

/** Everyone with an account: search, filter by type, and download as a spreadsheet. */
export default async function OpsPeoplePage({ searchParams }: PageProps<"/ops/people">) {
  const actor = await getActor();
  if (!actor) return null;
  const canManageAccounts = platformCityScope(actor, "platform.users.manage") === "all";
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 80) : "";
  const role = typeof params.role === "string" && params.role in PERSON_ROLES ? (params.role as PersonRole) : null;
  const status = params.status === "active" || params.status === "suspended" ? params.status : null;
  const page = typeof params.page === "string" ? Number.parseInt(params.page, 10) || 1 : 1;
  const [result, counts, statusCounts] = await Promise.all([listPeople(actor, { q, role, status }, page), countPeople(actor), countPeopleStatuses(actor)]);
  const everyone = ROLE_ORDER.reduce((sum, r) => sum + counts[r], 0);
  const exportHref = `/ops/people/export?${new URLSearchParams({ ...(q ? { q } : {}), ...(role ? { role } : {}), ...(status ? { status } : {}) }).toString()}`;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">People</h1>
          <p className="text-sm text-fg-muted">{everyone.toLocaleString("en-NG")} accounts in total.</p>
        </div>
        {/* A plain link: the browser downloads the file. */}
        <a href={exportHref} className={buttonClasses("secondary")} download>
          Download spreadsheet ({result.total.toLocaleString("en-NG")})
        </a>
      </div>

      <form action="/ops/people" method="get" className="flex flex-wrap gap-2" role="search">
        {role && <input type="hidden" name="role" value={role} />}
        {status && <input type="hidden" name="status" value={status} />}
        <label htmlFor="people-q" className="sr-only">
          Search people
        </label>
        <input
          id="people-q"
          name="q"
          defaultValue={q}
          placeholder="Search by name, email or phone"
          className="min-h-12 min-w-0 flex-1 rounded-[var(--radius-md)] border border-border bg-bg px-4 text-base outline-none focus:border-primary"
        />
        <button type="submit" className={buttonClasses("primary")}>
          Search
        </button>
      </form>

      <div className="flex flex-wrap gap-2" aria-label="Account type">
        <Link href={link({ q, status })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${!role ? "bg-primary text-primary-fg" : "border border-border bg-bg"}`}>
          Everyone ({everyone})
        </Link>
        {ROLE_ORDER.map((r) => (
          <Link key={r} href={link({ q, role: r, status })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${role === r ? "bg-primary text-primary-fg" : "border border-border bg-bg"}`}>
            {PERSON_ROLES[r]} ({counts[r]})
          </Link>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2" aria-label="Account status">
        <span className="mr-1 text-sm font-semibold text-fg-muted">Account status:</span>
        <Link href={link({ q, role })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${!status ? "bg-primary text-primary-fg" : "border border-border bg-bg"}`}>
          All statuses ({statusCounts.active + statusCounts.suspended})
        </Link>
        <Link href={link({ q, role, status: "active" })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${status === "active" ? "bg-primary text-primary-fg" : "border border-border bg-bg"}`}>
          Active ({statusCounts.active})
        </Link>
        <Link href={link({ q, role, status: "suspended" })} className={`rounded-full px-3 py-1.5 text-sm font-bold ${status === "suspended" ? "bg-danger text-white" : "border border-border bg-bg"}`}>
          Suspended ({statusCounts.suspended})
        </Link>
      </div>

      {result.people.length === 0 ? (
        <Card>
          <p className="text-fg-muted">{q || role || status ? "No accounts match these filters." : "Nobody here yet."}</p>
        </Card>
      ) : (
        <ul className="flex flex-col gap-2">
          {result.people.map((p) => (
            <li key={p.id} className="flex flex-col gap-2 rounded-[var(--radius-lg)] border border-border bg-bg p-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold">{p.name}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${ROLE_STYLE[p.role]}`}>{PERSON_ROLES[p.role]}</span>
                  {p.status !== "active" && <span className="rounded-full bg-danger px-2 py-0.5 text-xs font-bold text-white">{p.status}</span>}
                </div>
                {p.detail && <span className="text-sm">{p.detail}</span>}
                <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {p.phone && (
                    <a href={`tel:${p.phone}`} className="font-bold text-primary">
                      {formatPhoneNational(p.phone)}
                    </a>
                  )}
                  {p.email && (
                    <a href={`mailto:${p.email}`} className="break-all text-primary">
                      {p.email}
                    </a>
                  )}
                </span>
                {p.address && <span className="text-sm text-fg-muted">Home: {p.address}</span>}
              </div>
              <div className="flex shrink-0 flex-wrap gap-x-4 gap-y-1 text-sm text-fg-muted lg:flex-col lg:items-end lg:gap-1">
                <span>Joined {DATE.format(p.joinedAt)}</span>
                {p.role === "customer" && (
                  <span>
                    {p.orders} {p.orders === 1 ? "order" : "orders"} · {p.sends} {p.sends === 1 ? "package" : "packages"} sent
                  </span>
                )}
                {p.role === "rider" && <span>{p.deliveries} delivered</span>}
                {p.role === "business" && <span>{p.deliveries} {p.deliveries === 1 ? "delivery" : "deliveries"}</span>}
                {canManageAccounts && (p.status === "active" || p.status === "suspended") && (
                  <AccountStatusForm
                    status={p.status}
                    action={setAccountStatusAction.bind(null, p.id, p.status === "active" ? "suspended" : "active")}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {result.pages > 1 && (
        <nav className="flex items-center justify-between gap-3 text-sm font-bold" aria-label="Pages">
          {result.page > 1 ? (
            <Link href={link({ q, role, status, page: result.page - 1 })} className="text-primary">
              ← Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-fg-muted">
            Page {result.page} of {result.pages}
          </span>
          {result.page < result.pages ? (
            <Link href={link({ q, role, status, page: result.page + 1 })} className="text-primary">
              Older →
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
      <p className="text-xs text-fg-muted">This is personal information. Keep downloads private and delete them when you&apos;re done. Each download is recorded.</p>
    </>
  );
}
