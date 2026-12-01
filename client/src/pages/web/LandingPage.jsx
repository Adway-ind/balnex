import { Link } from "react-router-dom";
import {
  ArrowRight,
  FileText,
  HandCoins,
  MessageCircle,
  Package,
  WalletCards,
} from "lucide-react";
import { BrandMark, buttonClass } from "../../components/ui";
import Navbar from "./navbar";
import PricingSection from "./PricingSection";

const features = [
  {
    icon: HandCoins,
    title: "See who owes you",
    text: "Every unpaid balance is grouped by customer, with the largest overdue amounts first.",
  },
  {
    icon: MessageCircle,
    title: "Send payment reminders",
    text: "Send email reminders yourself on any plan. Plans above Basic can also schedule them around the due date.",
  },
  {
    icon: FileText,
    title: "Create invoices",
    text: "Create invoices with GST details, download itemised invoices as PDFs, and see what's paid, part-paid or overdue.",
  },
  {
    icon: Package,
    title: "Keep stock up to date",
    text: "When you add a product to an invoice, its stock goes down. If you cancel the invoice, the stock is added back.",
  },
];

const steps = [
  {
    title: "Add your customers",
    text: "Save their name, phone number and email address.",
  },
  {
    title: "Create an invoice",
    text: "Add products or services, then set the due date.",
  },
  {
    title: "Record each payment",
    text: "Record full or part payments, and Balnex updates what's left to pay.",
  },
  {
    title: "Follow up",
    text: "Check who's late, then call them or send a reminder.",
  },
];

const example = [
  ["UPI", "₹8,450"],
  ["Cash", "₹5,200"],
  ["Card", "₹2,300"],
];

// Shows what a shop sees at closing time. The figures are only an example.
function DayTotal() {
  return (
    <figure className="mx-auto w-full max-w-sm">
      <div className="rounded-t-xl bg-white px-7 pb-7 pt-8 text-brand-950">
        <div className="flex items-center justify-between">
          <p className="font-semibold">Received today</p>
          <WalletCards
            size={22}
            className="text-brand-600"
            aria-hidden="true"
          />
        </div>
        <p className="mt-2 text-5xl font-bold tracking-tight">₹15,950</p>

        <dl className="mt-7 border-t-2 border-dashed border-slate-300">
          {example.map(([method, amount]) => (
            <div
              key={method}
              className="flex justify-between border-b border-slate-200 py-3"
            >
              <dt className="text-slate-700">{method}</dt>
              <dd className="font-semibold tabular-nums">{amount}</dd>
            </div>
          ))}
        </dl>

        <div className="mt-5 flex items-center justify-between">
          <p className="text-slate-700">Still to collect</p>
          <p className="text-xl font-bold tabular-nums">₹6,780</p>
        </div>
      </div>
      {/* Torn receipt edge */}
      <svg aria-hidden="true" className="-mt-px block h-2.5 w-full">
        <defs>
          <pattern
            id="receipt-edge"
            width="16"
            height="10"
            patternUnits="userSpaceOnUse"
          >
            <path d="M0 0h16L8 10z" fill="white" />
          </pattern>
        </defs>
        <rect width="100%" height="10" fill="url(#receipt-edge)" />
      </svg>
      <figcaption className="mt-4 text-center text-sm text-brand-200">
        Example figures
      </figcaption>
    </figure>
  );
}

export default function LandingPage() {
  const signedIn = Boolean(localStorage.getItem("balnex_token"));
  const start = signedIn ? "/dashboard" : "/register";
  const startLabel = signedIn
    ? "Open dashboard"
    : "Start your 7-day free trial";

  return (
    <div className="bg-white text-slate-900">
      <Navbar />

      <main>
        <section className="bg-brand-950 px-5 py-16 text-white lg:py-24">
          <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-[1.2fr_1fr]">
            <div>
              <h1 className="max-w-xl text-4xl font-bold leading-[1.1] tracking-tight text-balance sm:text-6xl">
                Close the shop knowing every rupee.
              </h1>
              <p className="mt-6 max-w-lg text-lg leading-relaxed text-brand-100">
                Balnex shows what came in today, how customers paid and who
                still owes you. Then it helps you remind them.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link
                  to={start}
                  className={buttonClass("accent", "min-h-12 px-6 text-base")}
                >
                  {startLabel}
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
                <a
                  href="#how-it-works"
                  className="inline-flex min-h-12 items-center justify-center rounded-lg px-6 font-semibold text-white hover:bg-white/10"
                >
                  See how it works
                </a>
              </div>
            </div>
            <DayTotal />
          </div>
        </section>

        <section id="features" className="px-5 py-20 lg:py-24">
          <div className="mx-auto grid max-w-6xl gap-12 lg:grid-cols-[1fr_2fr]">
            <div>
              <h2 className="text-3xl font-bold tracking-tight text-brand-950 text-balance">
                From the first bill to the last payment
              </h2>
              <p className="mt-3 text-slate-600">
                Keep your invoices, payments, reminders and stock together.
              </p>
            </div>
            <ul className="grid gap-x-10 gap-y-10 sm:grid-cols-2">
              {features.map(({ icon: Icon, title, text }) => (
                <li key={title}>
                  <Icon
                    size={26}
                    className="text-brand-600"
                    aria-hidden="true"
                  />
                  <h3 className="mt-4 text-lg font-semibold text-brand-950">
                    {title}
                  </h3>
                  <p className="mt-1.5 leading-relaxed text-slate-600">
                    {text}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section
          id="how-it-works"
          className="bg-brand-50 px-5 py-20 lg:py-24"
        >
          <div className="mx-auto max-w-6xl">
            <h2 className="text-3xl font-bold tracking-tight text-brand-950">
              How it works
            </h2>
            <ol className="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {steps.map((step, index) => (
                <li
                  key={step.title}
                  className="border-t-2 border-brand-700 pt-5"
                >
                  <h3 className="text-lg font-semibold text-brand-950">
                    {index + 1}. {step.title}
                  </h3>
                  <p className="mt-1.5 leading-relaxed text-slate-700">
                    {step.text}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <PricingSection />

        <section className="bg-brand-900 px-5 py-16 text-white">
          <div className="mx-auto flex max-w-6xl flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="max-w-xl text-3xl font-bold tracking-tight text-balance">
              See what your shop is owed.
            </h2>
            <Link
              to={start}
              className={buttonClass("accent", "min-h-12 shrink-0 px-6")}
            >
              {startLabel}
            </Link>
          </div>
        </section>
      </main>

      <footer className="bg-brand-950 px-5 py-8 text-brand-100">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <BrandMark inverse />
          <p className="text-sm">© {new Date().getFullYear()} Balnex</p>
        </div>
      </footer>
    </div>
  );
}
