import type { Metadata } from "next";
import { LegalPage } from "../_components/legal-page";

export const metadata: Metadata = { title: "Privacy notice" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy notice" updated="3 October 2026">
      <section>
        <h2>Who we are</h2>
        <p>
          Deliverr is a delivery and shopping service in Nigeria. This notice explains what personal information we collect, why, and the choices you
          have. It is written with the Nigeria Data Protection Act 2023 in mind. [Registered company name and address to be added.]
        </p>
      </section>
      <section>
        <h2>What we collect</h2>
        <ul>
          <li>Account details: your name, email address, phone number and password (stored only in a scrambled form we can&apos;t read).</li>
          <li>Delivery details: pickup and drop-off addresses, the receiver&apos;s name and phone number, package notes and delivery codes.</li>
          <li>Orders and payments: what you ordered, amounts, and payment status. Card details are handled by Paystack; we never see or store your card number.</li>
          <li>Riders: identity and vehicle details you give us, and your location while you are online, so we can offer you nearby jobs and show progress to customers.</li>
          <li>Businesses: business name, branches, opening hours, products and payout details.</li>
          <li>
            Receivers: when a rider hands over a package, they take a photo of you holding it, after asking you. If you say no, they photograph the package in your
            hands instead. Only the sender and Deliverr can see it, as proof of delivery.
          </li>
          <li>Messages you send us through Help, and basic technical logs (for example the time of a request) used to keep the service safe and working.</li>
        </ul>
      </section>
      <section>
        <h2>Why we use it</h2>
        <ul>
          <li>To create your account and let you sign in safely.</li>
          <li>To price, arrange, track and complete deliveries and orders.</li>
          <li>To take payments, pay shops and riders, and send refunds.</li>
          <li>To send you texts and notifications about your deliveries and orders.</li>
          <li>To answer your questions, handle problems and prevent fraud.</li>
          <li>To meet our legal and accounting duties.</li>
        </ul>
        <p>We do not sell your information, and we do not use it for advertising.</p>
      </section>
      <section>
        <h2>Who we share it with</h2>
        <ul>
          <li>The rider on your delivery gets the pickup and drop-off details and phone numbers they need to do the job.</li>
          <li>The shop you order from gets your order and delivery details.</li>
          <li>Paystack processes payments and refunds.</li>
          <li>Our hosting and database providers store the app&apos;s data for us.</li>
          <li>Our text message provider sends delivery texts and codes.</li>
          <li>Authorities, when the law requires it.</li>
        </ul>
        <p>Some of these providers may store data outside Nigeria. We only use providers that protect it properly.</p>
      </section>
      <section>
        <h2>How long we keep it</h2>
        <p>
          We keep your account details while your account is open. Order, delivery and payment records are kept for as long as the law requires for tax and
          accounting. For riders we keep only the latest location, which is replaced each time it updates; we don&apos;t keep a trail of where you have been.
          Delivery photos can be seen for 90 days.
        </p>
      </section>
      <section>
        <h2>Your rights</h2>
        <p>
          You can ask to see the information we hold about you, correct it, delete it, or object to how we use it. Some records (such as payments) we may
          need to keep by law. To do any of this, contact us using the details below. You can also complain to the Nigeria Data Protection Commission.
        </p>
      </section>
    </LegalPage>
  );
}
