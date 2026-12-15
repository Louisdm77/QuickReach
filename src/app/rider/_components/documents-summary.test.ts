import { describe, expect, it } from "vitest";
import { documentsSummary } from "./documents-summary";

const doc = (label: string, status: "missing" | "submitted" | "approved" | "rejected", required = true) => ({ label, status, required });

describe("documentsSummary", () => {
  it("puts a refused document first, naming it", () => {
    const s = documentsSummary([doc("Driver's licence", "rejected"), doc("Vehicle papers", "missing"), doc("ID", "submitted")]);
    expect(s).toMatchObject({ tone: "danger", needsAction: true, title: "1 document needs a new upload" });
    expect(s.detail).toContain("Driver's licence");
  });

  it("then documents still needed", () => {
    expect(documentsSummary([doc("ID", "missing"), doc("Licence", "missing"), doc("Papers", "approved")])).toMatchObject({ tone: "warning", title: "2 documents still needed", needsAction: true });
  });

  it("ignores optional documents that are missing", () => {
    expect(documentsSummary([doc("ID", "approved"), doc("Insurance", "missing", false)])).toMatchObject({ tone: "success", needsAction: false });
  });

  it("says when documents are being checked", () => {
    expect(documentsSummary([doc("ID", "approved"), doc("Licence", "submitted")])).toMatchObject({ tone: "info", title: "Being checked", needsAction: false });
  });
});
