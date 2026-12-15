"use client";

/** Opens the browser's print screen, where the page can also be saved as a PDF. Hidden on the printout. */
export function PrintButton({ label = "Save or print" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className="rounded-full border border-border bg-bg px-4 py-2 text-sm font-bold print:hidden">
      {label}
    </button>
  );
}
