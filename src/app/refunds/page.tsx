import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "../_components/legal-page";

export const metadata: Metadata = { title: "Refund policy" };

export default function RefundsPage() {
  return (
    <LegalPage title="Refund policy" updated="1 October 2026">
      <section>
        <h2>Full refund</h2>
        <p>You get back everything you paid (items and delivery fee) when:</p>
        <ul>
          <li>you cancel a package send before the rider has collected it;</li>
          <li>a shop can&apos;t take your order and cancels it;</li>
          <li>a delivery is cancelled before the rider collects it, by you, the shop or QuickReach;</li>
          <li>your payment went through after the order or send had already been cancelled.</li>
        </ul>
      </section>
      <section>
        <h2>Item money only</h2>
        <p>
          If the rider can&apos;t reach the receiver and the order has to be taken back to the shop, we refund the money for the items. The delivery fee is
          not refunded, because the rider made the trip. The same applies to a package send that is brought back: the delivery fee is not refunded.
        </p>
      </section>
      <section>
        <h2>Once it is delivered</h2>
        <p>
          After the receiver gives the rider their delivery code, the delivery is complete. If something is wrong with what arrived, tell us through Help in
          the app as soon as you can. We look at each case and, where it is fair, arrange a full or part refund with the shop.
        </p>
      </section>
      <section>
        <h2>Unpaid orders</h2>
        <p>An order or send that is not paid within one hour is cancelled automatically. Nothing is charged, so there is nothing to refund.</p>
      </section>
      <section>
        <h2>How refunds are paid</h2>
        <p>
          Refunds go back to the card or account you paid with, through our payment partner Paystack. We start the refund straight away; your bank usually
          shows it within a few working days, depending on the bank. You can see the refund status on the order or send in the app.
        </p>
      </section>
      <section>
        <h2>Questions</h2>
        <p>
          Open <Link href="/help" className="font-semibold text-primary">Help</Link> in the app and send us a message with your order or send reference.
        </p>
      </section>
    </LegalPage>
  );
}
