import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "../_components/legal-page";

export const metadata: Metadata = { title: "Terms of use" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use" updated="3 October 2026">
      <section>
        <h2>About these terms</h2>
        <p>
          These terms apply when you use Dehlivar to send packages, order from shops, sell as a business or deliver as a rider. By creating an account
          you agree to them, and to our{" "}
          <Link href="/privacy" className="font-semibold text-primary">Privacy notice</Link> and{" "}
          <Link href="/refunds" className="font-semibold text-primary">Refund policy</Link>. [Registered company name to be added.]
        </p>
      </section>
      <section>
        <h2>Your account</h2>
        <ul>
          <li>Each account is one type: customer, business or rider. Give true details and keep your password private.</li>
          <li>You are responsible for what happens on your account. Contact us if you think someone else has used it.</li>
          <li>Businesses and riders are checked by Dehlivar before they can sell or take jobs. We can pause or close an account that breaks these terms.</li>
        </ul>
      </section>
      <section>
        <h2>Prices and payment</h2>
        <ul>
          <li>You see the full price (items, delivery fee and any Dehlivar service fee, each on its own line) before you pay. The price Dehlivar shows is the price you pay.</li>
          <li>Payments are made through Paystack. A delivery or order only goes ahead once payment is confirmed.</li>
          <li>Unpaid orders and sends are cancelled after one hour.</li>
        </ul>
      </section>
      <section>
        <h2>Pickup and delivery codes</h2>
        <p>
          Each delivery has a pickup code and a delivery code. The rider must give the right code to collect and to hand over. Only share the delivery code
          with the receiver: giving it to the rider confirms the package was received. If the rider can&apos;t reach the receiver, they wait and then bring the
          package back.
        </p>
      </section>
      <section>
        <h2>What you can&apos;t send or sell</h2>
        <ul>
          <li>Anything illegal, stolen or counterfeit, including drugs, weapons and ammunition.</li>
          <li>Dangerous items such as explosives, gas cylinders, fuel or harmful chemicals.</li>
          <li>Cash, live animals, or anything a rider can&apos;t carry safely on their vehicle.</li>
        </ul>
        <p>A rider can refuse a package that looks unsafe. We may report illegal items to the authorities.</p>
      </section>
      <section>
        <h2>Shops and riders</h2>
        <p>
          Shops are responsible for what they sell, its quality and its description. Riders are responsible for carrying packages with care and following
          the law on the road. Dehlivar connects customers, shops and riders and handles payment between them. Dehlivar charges shops a commission on
          sales made through the app; the current rate is shown on each shop&apos;s Money page.
        </p>
      </section>
      <section>
        <h2>Problems and our responsibility</h2>
        <p>
          If something goes wrong, contact us (details below) and we will look into it fairly.
          We are not responsible for delays or losses caused by things outside our control, such as road closures, weather or wrong details given to us.
          Nothing in these terms takes away rights you have under Nigerian consumer protection law.
        </p>
      </section>
      <section>
        <h2>Changes</h2>
        <p>We may update these terms. The date at the top shows the latest version. If a change is important, we will tell you in the app.</p>
      </section>
    </LegalPage>
  );
}
