import React from "react";
import { ShieldCheck, Mail, Lock, MessageCircle, Database, UserCheck } from "lucide-react";

const sections = [
  {
    icon: Database,
    title: "1. Information We Collect",
    content: (
      <>
        <p>Balnex may collect and process the following information when you use our platform:</p>
        <ul>
          <li>Business name, contact details and business profile information.</li>
          <li>User account information, including names, email addresses and login credentials.</li>
          <li>Customer information entered or managed by your business.</li>
          <li>Invoices, transactions, payment records and other business data entered into Balnex.</li>
          <li>Technical information such as browser type, device information and usage logs.</li>
        </ul>
      </>
    ),
  },
  {
    icon: MessageCircle,
    title: "2. WhatsApp Business Integration",
    content: (
      <>
        <p>
          Balnex may integrate with the WhatsApp Business Platform provided by
          Meta to help businesses communicate with their customers.
        </p>
        <p>When a business connects its WhatsApp account, we may process:</p>
        <ul>
          <li>WhatsApp business account and phone number identifiers.</li>
          <li>Customer phone numbers and available WhatsApp profile names.</li>
          <li>Incoming and outgoing message content.</li>
          <li>Message timestamps, delivery statuses and related metadata.</li>
          <li>Media and attachments shared through WhatsApp, where supported.</li>
        </ul>
        <p>
          This information is used to display and manage customer conversations
          within the Balnex platform and to facilitate messages requested by
          the connected business.
        </p>
        <p>
          WhatsApp services are also subject to Meta's applicable terms and
          privacy policies.
        </p>
      </>
    ),
  },
  {
    icon: UserCheck,
    title: "3. How We Use Information",
    content: (
      <>
        <p>We use collected information to:</p>
        <ul>
          <li>Provide and maintain Balnex services.</li>
          <li>Manage business operations, customers, invoices and records.</li>
          <li>Enable WhatsApp customer communication and message management.</li>
          <li>Authenticate users and protect business accounts.</li>
          <li>Provide customer support and troubleshoot technical issues.</li>
          <li>Improve platform performance, reliability and security.</li>
          <li>Meet applicable legal and regulatory requirements.</li>
        </ul>
      </>
    ),
  },
  {
    icon: Lock,
    title: "4. Data Storage and Security",
    content: (
      <>
        <p>
          We use appropriate technical and organizational measures designed
          to protect information against unauthorized access, loss, misuse,
          alteration or disclosure.
        </p>
        <p>
          Access to business information is restricted according to account
          permissions and operational requirements. However, no online
          platform or electronic storage system can be guaranteed to be
          completely secure.
        </p>
      </>
    ),
  },
  {
    icon: Database,
    title: "5. Sharing of Information",
    content: (
      <>
        <p>We do not sell personal information.</p>
        <p>Information may be shared when necessary with:</p>
        <ul>
          <li>
            Service providers that support hosting, infrastructure,
            communications and platform operations.
          </li>
          <li>
            Meta and WhatsApp when a business uses the WhatsApp integration.
          </li>
          <li>
            Authorities or other parties when required by applicable law.
          </li>
          <li>
            Relevant parties when necessary to protect our rights, users
            or platform security.
          </li>
        </ul>
        <p>
          Service providers are expected to handle information in accordance
          with applicable contractual and legal obligations.
        </p>
      </>
    ),
  },
  {
    icon: Lock,
    title: "6. Data Retention",
    content: (
      <p>
        We retain information for as long as necessary to provide our services,
        maintain business records, resolve disputes, enforce agreements and
        comply with legal obligations. Retention periods may vary depending on
        the type of information and the requirements of the business using
        Balnex.
      </p>
    ),
  },
  {
    icon: UserCheck,
    title: "7. Your Rights and Data Deletion",
    content: (
      <>
        <p>
          Depending on applicable law, individuals may request access to,
          correction of or deletion of their personal information.
        </p>
        <p>
          If you want to request deletion of information associated with your
          Balnex account or WhatsApp integration, contact us using the details
          below. We may need to verify your identity or authority before
          processing a request.
        </p>
        <p>
          Certain information may need to be retained where required by law
          or for legitimate business purposes.
        </p>
      </>
    ),
  },
  {
    icon: ShieldCheck,
    title: "8. Third-Party Services",
    content: (
      <p>
        Balnex may connect with third-party services, including Meta's
        WhatsApp Business Platform. These services operate under their own
        terms, privacy policies and data practices. We encourage users to
        review the policies of any third-party service they connect.
      </p>
    ),
  },
  {
    icon: UserCheck,
    title: "9. Children's Privacy",
    content: (
      <p>
        Balnex is designed for business use and is not intended for children.
        We do not knowingly collect personal information directly from
        children through the platform.
      </p>
    ),
  },
  {
    icon: ShieldCheck,
    title: "10. Changes to This Policy",
    content: (
      <p>
        We may update this Privacy Policy from time to time to reflect changes
        in our services, legal requirements or data practices. Updated
        versions will be published on this page with a revised effective date.
      </p>
    ),
  },
];

export default function PrivacyPolicy() {
  return (
    <main className="min-h-screen bg-[#f7f8fc] text-slate-800">
      <section className="relative overflow-hidden bg-[#101a35] px-5 py-20 text-white sm:py-28">
        <div className="absolute -right-20 -top-32 h-96 w-96 rounded-full bg-blue-500/20 blur-3xl" />
        <div className="relative mx-auto max-w-5xl">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm text-blue-100">
            <ShieldCheck size={17} />
            Privacy & Data Protection
          </div>

          <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-6xl">
            Your privacy matters to us.
          </h1>

          <p className="mt-6 max-w-2xl text-base leading-8 text-slate-300 sm:text-lg">
            Learn how Balnex collects, uses, stores and protects information
            when you use our business management platform and connected services.
          </p>

          <p className="mt-8 text-sm text-slate-400">
            Effective date: December 21, 2026
          </p>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-5 py-14">
        <div className="mb-10 rounded-2xl border border-blue-100 bg-white p-6 shadow-sm sm:p-8">
          <h2 className="text-xl font-semibold text-slate-900">
            About this Privacy Policy
          </h2>
          <p className="mt-3 leading-7 text-slate-600">
            This Privacy Policy explains how Adway Creations ("we", "us" or
            "our"), through Balnex, handles information relating to users,
            businesses and customers who interact with the platform.
          </p>
        </div>

        <div className="space-y-5">
          {sections.map((section, index) => {
            const Icon = section.icon;

            return (
              <article
                key={section.title}
                className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:shadow-md sm:p-8"
              >
                <div className="flex items-start gap-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700">
                    <Icon size={21} />
                  </div>

                  <div className="min-w-0 flex-1">
                    <h2 className="text-lg font-semibold text-slate-900">
                      {section.title}
                    </h2>
                    <div className="mt-4 space-y-3 text-sm leading-7 text-slate-600 sm:text-base">
                      {section.content}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-10 rounded-2xl bg-[#101a35] p-7 text-white sm:p-10">
          <div className="flex items-center gap-3">
            <Mail size={22} className="text-blue-300" />
            <h2 className="text-2xl font-semibold">Contact Us</h2>
          </div>

          <p className="mt-4 leading-7 text-slate-300">
            If you have questions about this Privacy Policy, your personal
            information or a data deletion request, please contact:
          </p>

          <div className="mt-6 space-y-2 text-sm">
            <p className="font-semibold text-white">Adway Creations</p>
            <p className="text-slate-300">
              Kattappana, Idukki, Kerala, India – 685508
            </p>
            <p className="text-slate-300">
              Email: adwaycreation@gmail.com
            </p>
            <p className="text-slate-300">
              Website: https://balnex.adwaycreations.com
            </p>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 bg-white px-5 py-7 text-center text-sm text-slate-500">
        © {new Date().getFullYear()} Balnex · Developed by Adway Creations
      </footer>
    </main>
  );
}