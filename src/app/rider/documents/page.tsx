import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getMyRiderProfile, myDocuments } from "@/modules/fleet/server";
import { requireSession } from "@/modules/identity/server";
import { Alert } from "@/ui";
import { PageTitle } from "../../_components/app-shell";
import { DocumentUpload } from "../_components/document-upload";
import { documentsSummary } from "../_components/documents-summary";

export const metadata: Metadata = { title: "Documents" };

/** The rider's documents: one clear status, then each document with what to do next. */
export default async function RiderDocumentsPage() {
  const session = await requireSession("/rider/documents");
  const profile = await getMyRiderProfile(session.userId);
  if (!profile || profile.status === "offboarded") redirect("/rider/apply");
  const documents = (await myDocuments(session.userId)).filter((d) => d.kind !== "photo");
  const summary = documentsSummary(documents);

  return (
    <>
      <PageTitle back={{ href: "/rider", label: "Jobs" }} sub="Dehlivar checks these before you can ride, and again when they change.">Your documents</PageTitle>

      <Alert tone={summary.tone} title={summary.title}>{summary.detail}</Alert>

      <ul className="flex flex-col overflow-hidden rounded-[var(--radius-lg)] border border-border bg-bg">
        {documents.map((d) => (
          <DocumentUpload key={d.kind} kind={d.kind} label={d.label} status={d.status} reason={d.rejectionReason} required={d.required} />
        ))}
      </ul>

      <div className="flex items-center justify-between gap-3 rounded-[var(--radius-lg)] border border-border bg-bg p-4 text-sm">
        <span className="flex flex-col">
          <span className="font-semibold">Rider selfie</span>
          <span className="text-fg-muted">{profile.photoUrl ? "Taken. Customers see it when you're on their delivery." : "Needed before you can go online."}</span>
        </span>
        <Link href="/account" className="shrink-0 font-bold text-primary">{profile.photoUrl ? "Update" : "Take it"} →</Link>
      </div>

      <section className="flex flex-col gap-1 rounded-[var(--radius-lg)] bg-surface p-4 text-sm text-fg-muted">
        <h2 className="font-semibold text-fg">How checking works</h2>
        <p>Upload a clear photo of each document. Dehlivar checks it, usually within a day, and may call you. If one can&apos;t be accepted, you&apos;ll see why here and can upload it again.</p>
      </section>
    </>
  );
}
