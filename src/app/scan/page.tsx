import type { Metadata } from "next";
import { PageTitle } from "../_components/app-shell";
import { PublicFrame } from "../_components/public-frame";
import { Scanner } from "./scanner";

export const metadata: Metadata = { title: "Scan a QR code" };

/** Scan a rider's or business's QuickReach QR code to open their profile. */
export default function ScanPage() {
  return (
    <PublicFrame>
      <PageTitle sub="Check a rider is a real QuickReach rider, or open a shop, by scanning their QR code.">Scan a QR code</PageTitle>
      <Scanner />
    </PublicFrame>
  );
}
