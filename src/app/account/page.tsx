import type { Metadata } from "next";
import Link from "next/link";
import { getMyRiderProfile } from "@/modules/fleet/server";
import { getAccountRole, getActor, getProfile, requireSession } from "@/modules/identity/server";
import { pushPublicKey } from "@/modules/notifications/server";
import { getMyAddress } from "@/modules/orders/server";
import { getBusinessOverview, listMyBusinesses } from "@/modules/organizations/server";
import { formatPhoneNational } from "@/platform/phone";
import { db } from "@/platform/db";
import { supabaseServer } from "@/platform/supabase";
import { Alert, buttonClasses, Card, SubmitButton } from "@/ui";
import { signOutAction } from "../(auth)/actions";
import { PageTitle } from "../_components/app-shell";
import { helpCount } from "../_components/help-count";
import { PushToggle } from "../_components/push-toggle";
import { RiderAccountCard } from "./rider-account-card";
import { updateBusinessAction, updateProfileAction } from "./actions";
import { AREA } from "./area";
import { DetailsForm } from "./profile-forms";

async function firstBusiness(actor: NonNullable<Awaited<ReturnType<typeof getActor>>>, userId: string) {
  const mine = (await listMyBusinesses(userId)).filter((b) => b.status !== "closed");
  return mine[0] ? getBusinessOverview(actor, mine[0].slug).catch(() => null) : null;
}

export const metadata: Metadata = { title: "Account" };


const NOTIFY_REASON: Record<"staff" | "business" | "rider" | "customer", string> = {
  staff: "Get an alert on this device when something needs Deliverr's attention.",
  business: "Get an alert when a new order comes in and when your deliveries move along.",
  rider: "Get an alert when a new delivery job comes in near you.",
  customer: "Get an alert when your order or package moves to the next step, and when support replies.",
};

/** Your profile (name, phone, and your business, rider details or address), sign-in security and signing out. */
export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  const session = await requireSession("/account");
  const [profile, role, params] = await Promise.all([getProfile(session.userId), getAccountRole(db(), session.userId), searchParams]);
  const supabase = await supabaseServer();
  const { data: factors } = await supabase.auth.mfa.listFactors();
  const hasMfa = (factors?.totp ?? []).some((f) => f.status === "verified");
  const info = role ? AREA[role] : null;
  const actor = await getActor();
  const [rider, business, home, pushKey, unreadHelp] = await Promise.all([
    role === "rider" ? getMyRiderProfile(session.userId) : Promise.resolve(null),
    role === "business" && actor ? firstBusiness(actor, session.userId) : Promise.resolve(null),
    role === "customer" && actor ? getMyAddress(actor) : Promise.resolve(null),
    pushPublicKey().catch(() => null),
    helpCount(session.userId),
  ]);

  return (
    <>
      <PageTitle back={{ href: info?.home ?? "/start", label: info?.label ?? "Back" }}>Account</PageTitle>
      {params.password_updated && <Alert tone="success">Your password has been updated.</Alert>}

      {role === "rider" && rider ? (
        <RiderAccountCard
          name={profile?.displayName ?? "Not set"}
          email={profile?.email ?? "no email"}
          photoUrl={rider.photoUrl}
          updateAction={updateProfileAction}
          fields={[
            { name: "displayName", label: "Your name", value: profile?.displayName ?? "", autoComplete: "name" },
            {
              name: "phone",
              label: "Phone number",
              type: "tel",
              value: profile?.phone ? formatPhoneNational(profile.phone) : rider.phone ? formatPhoneNational(rider.phone) : "",
              autoComplete: "tel",
              hint: "Businesses and customers call you on this number.",
            },
          ]}
          city={rider.city}
          vehicle={rider.vehicle ? [rider.vehicle.color, rider.vehicle.make, rider.vehicle.model].filter(Boolean).join(" ") || rider.vehicle.type : "Not set"}
          plateNumber={rider.vehicle?.plateNumber ?? "Not set"}
          status={rider.status === "active" ? "Approved" : rider.status === "pending_verification" ? "Waiting for approval" : rider.status}
        />
      ) : (
        <Card className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent font-display text-2xl font-extrabold text-accent-fg" aria-hidden>
              {(profile?.displayName ?? "?").slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate font-display text-xl font-extrabold">{profile?.displayName ?? "Not set"}</p>
              <p className="truncate text-sm text-fg-muted">
                {info?.kind ?? "Account type not chosen yet"} · {profile?.email ?? "no email"}
              </p>
            </div>
          </div>
          <h2 className="font-semibold">Your details</h2>
          <DetailsForm
            action={updateProfileAction}
            fields={[
              { name: "displayName", label: "Your name", value: profile?.displayName ?? "", autoComplete: "name" },
              {
                name: "phone",
                label: "Phone number",
                type: "tel",
                value: profile?.phone ? formatPhoneNational(profile.phone) : "",
                autoComplete: "tel",
                hint: "Riders and Deliverr call you on this number.",
              },
            ]}
          />
        </Card>
      )}

      {role === "rider" && rider && (
        <Link href="/rider/reviews" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <span className="flex flex-col">
            <span className="font-bold">Your reviews</span>
            <span className="text-sm text-fg-muted">See your star ratings and customer comments.</span>
          </span>
          <span className="shrink-0 whitespace-nowrap font-bold text-primary">View →</span>
        </Link>
      )}

      {business && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">Your business</h2>
          {business.canEditDetails ? (
            <DetailsForm
              action={updateBusinessAction.bind(null, business.id)}
              fields={[
                { name: "name", label: "Business name", value: business.name, autoComplete: "organization" },
                { name: "phone", label: "Business phone", type: "tel", value: business.contactPhone ? formatPhoneNational(business.contactPhone) : "", hint: "Shown to Deliverr and used for order texts." },
              ]}
            />
          ) : (
            <>
              <Row label="Business" value={business.name} />
              <Row label="Phone" value={business.contactPhone ? formatPhoneNational(business.contactPhone) : "Not set"} />
            </>
          )}
          <Row label="Type" value={business.vendorTypeName} />
          <Row label="Status" value={business.status === "active" ? "Verified" : business.status === "pending_verification" ? "Not verified yet" : business.status} />
          <Link href={`/business/${business.slug}/branches`} className="text-sm font-bold text-primary">
            Branches and addresses →
          </Link>
        </Card>
      )}



      {role === "customer" && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">Your address</h2>
          {home ? (
            <p className="text-sm">
              {[home.line1, home.area].filter(Boolean).join(", ")}
              {home.landmark ? <span className="block text-fg-muted">Landmark: {home.landmark}</span> : null}
            </p>
          ) : (
            <p className="text-sm text-fg-muted">Not added yet. We fill it in for your orders once it&apos;s saved.</p>
          )}
          <Link href="/address?next=/account" className={buttonClasses("secondary")}>
            {home ? "Change address" : "Add your address"}
          </Link>
        </Card>
      )}

      {pushKey && (
        <Card className="flex flex-col gap-3">
          <h2 className="font-semibold">Phone notifications</h2>
          <PushToggle publicKey={pushKey} variant="full" reason={NOTIFY_REASON[role ?? "customer"]} />
        </Card>
      )}

      {role !== "staff" && (
        <Link href="/help" className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4">
          <span className="flex flex-col">
            <span className="font-bold">Help and support{unreadHelp ? <span className="ml-1 text-danger">({unreadHelp})</span> : null}</span>
            <span className="text-sm text-fg-muted">Chat with Deliverr, or call, WhatsApp or email us.</span>
          </span>
          <span className="shrink-0 whitespace-nowrap font-bold text-primary">Open →</span>
        </Link>
      )}

      <Card className="flex flex-col gap-3">
        <h2 className="font-semibold">Security</h2>
        <Row label="Two-step verification" value={hasMfa ? "On" : "Off"} />
        {!hasMfa && (
          <>
            <p className="text-sm text-fg-muted">{role === "staff" ? "Required for admins. " : ""}Asks for a code from an authenticator app when you sign in.</p>
            <Link href="/mfa/setup?next=/account" className={buttonClasses("secondary")}>
              Turn on two-step verification
            </Link>
          </>
        )}
        <Link href="/forgot-password" className="text-sm font-medium text-primary">
          Change password
        </Link>
      </Card>

      <form action={signOutAction}>
        <SubmitButton pendingLabel="Signing out..." variant="secondary">
          Sign out
        </SubmitButton>
      </form>
    </>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap justify-between gap-2 text-sm">
      <span className="text-fg-muted">{label}</span>
      <span className="font-medium">{value}</span>
    </div>
  );
}
