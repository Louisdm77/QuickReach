type Doc = { label: string; required: boolean; status: "missing" | "submitted" | "approved" | "rejected" };

export type DocumentsSummary = { tone: "success" | "info" | "warning" | "danger"; title: string; detail: string; needsAction: boolean };

/** One plain status for the rider's documents, most urgent first. */
export function documentsSummary(documents: Doc[]): DocumentsSummary {
  const required = documents.filter((d) => d.required);
  const rejected = required.filter((d) => d.status === "rejected");
  const missing = required.filter((d) => d.status === "missing");
  const checking = documents.filter((d) => d.status === "submitted");
  const names = (list: Doc[]) => list.map((d) => d.label).join(", ");
  if (rejected.length > 0) {
    return { tone: "danger", needsAction: true, title: `${rejected.length} ${rejected.length === 1 ? "document needs" : "documents need"} a new upload`, detail: `Dehlivar couldn't accept: ${names(rejected)}. The reason is shown below.` };
  }
  if (missing.length > 0) {
    return { tone: "warning", needsAction: true, title: `${missing.length} ${missing.length === 1 ? "document" : "documents"} still needed`, detail: `Please upload: ${names(missing)}.` };
  }
  if (checking.length > 0) {
    return { tone: "info", needsAction: false, title: "Being checked", detail: `Dehlivar is checking ${names(checking)}. You'll see the result here.` };
  }
  return { tone: "success", needsAction: false, title: "All documents approved", detail: "Nothing to do. If a document changes or expires, upload the new one here." };
}
