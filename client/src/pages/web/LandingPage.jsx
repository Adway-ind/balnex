import { Link } from "react-router-dom";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  Check,
  CheckCircle2,
  Download,
  FileSignature,
  FileSpreadsheet,
  FileText,
  MailCheck,
  Package,
  QrCode,
  ReceiptText,
  ShieldCheck,
  Split,
  Users,
} from "lucide-react";
import BalnexAgent from "../../components/BalnexAgent";
import { FestivalBanner, FestivalDecor } from "../../components/Festival";
import { useFestival } from "../../lib/festival";
import { BrandMark, buttonClass } from "../../components/ui";
import Navbar from "./navbar";
import PricingSection from "./PricingSection";
import PrivacyPolicy from "./pages/PrivacyPolicy";


// Every name and figure on this page is an example, not a real shop's.

const card = "rounded-xl border border-slate-200 bg-white shadow-md";
const tile = "rounded-lg border border-slate-200 bg-slate-50 p-3";
const eyebrow =
  "text-xs font-semibold uppercase tracking-[0.08em] text-brand-600";
const sectionTitle =
  "text-3xl font-bold tracking-tight text-brand-950 text-balance md:text-4xl";

const pill = {
  paid: "bg-emerald-50 text-emerald-700",
  part: "bg-amber-50 text-amber-800",
  overdue: "bg-red-50 text-red-700",
};

function Eyebrow({ children, className = "" }) {
  return <p className={`${eyebrow} ${className}`}>{children}</p>;
}

function Note({ icon: Icon, title, text, dark = false, className = "" }) {
  return (
    <div
      className={`items-center gap-2.5 rounded-xl border px-3.5 py-2.5 shadow-2xl ${
        dark
          ? "border-brand-800 bg-brand-900 text-white"
          : "border-slate-200 bg-white text-brand-950"
      } ${className}`}
    >
      <span
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${
          dark ? "bg-brand-600 text-white" : "bg-emerald-50 text-emerald-700"
        }`}
      >
        <Icon size={17} aria-hidden="true" />
      </span>
      <div className="text-xs">
        <p className="font-semibold">{title}</p>
        <p className={dark ? "text-brand-200" : "text-slate-600"}>{text}</p>
      </div>
    </div>
  );
}

function Stat({ label, value, note, tone = "text-slate-600" }) {
  return (
    <div className={tile}>
      <p className="text-xs text-slate-600">{label}</p>
      <p className="mt-0.5 text-lg font-bold tabular-nums text-brand-950">
        {value}
      </p>
      <p className={`mt-0.5 text-xs font-medium tabular-nums ${tone}`}>
        {note}
      </p>
    </div>
  );
}

/** A picture of the Balnex dashboard, with example figures. */
function HeroDashboard() {
  return (
    <figure className="relative">
      <Note
        icon={CheckCircle2}
        title="Payment received · ₹12,600"
        text="UPI from Rajesh Hardware · Just now"
        className="absolute -right-2 -top-6 z-10 hidden sm:flex"
      />

      <div className="overflow-hidden rounded-xl border border-brand-800 bg-white text-brand-950 shadow-2xl">
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <div className="flex items-center gap-2">
            {[1, 2, 3].map((dot) => (
              <span key={dot} className="h-2.5 w-2.5 rounded-full bg-slate-300" />
            ))}
            <span className="ml-2 text-xs text-slate-600">
              Balnex · Dashboard
            </span>
          </div>
          <span className="rounded bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
            This month
          </span>
        </div>

        <div className="flex flex-col gap-3 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Billed" value="₹4,82,450" note="142 bills" />
            <Stat label="Received" value="₹4,13,550" note="86% collected" tone="text-emerald-700" />
            <Stat label="Still to collect" value="₹68,900" note="9 customers" />
            <Stat label="Overdue" value="6 bills" note="₹24,300 due" tone="text-red-700" />
          </div>

          <div className="grid gap-3 sm:grid-cols-12">
            <div className="rounded-lg border border-slate-200 p-3.5 sm:col-span-5">
              <p className="text-sm font-semibold">How customers paid</p>
              <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-slate-100">
                <span className="w-3/5 bg-brand-600" />
                <span className="w-1/4 bg-marigold-400" />
                <span className="w-1/6 bg-brand-950" />
              </div>
              <dl className="mt-3 space-y-1.5 text-xs">
                {[
                  ["UPI", "₹2,94,200", "bg-brand-600"],
                  ["Cash", "₹1,15,800", "bg-marigold-400"],
                  ["Card", "₹72,450", "bg-brand-950"],
                ].map(([method, amount, colour]) => (
                  <div key={method} className="flex justify-between">
                    <dt className="flex items-center gap-1.5 text-slate-600">
                      <span className={`h-2 w-2 rounded-full ${colour}`} />
                      {method}
                    </dt>
                    <dd className="font-semibold tabular-nums">{amount}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="rounded-lg border border-slate-200 p-3.5 sm:col-span-7">
              <div className="flex justify-between">
                <p className="text-sm font-semibold">Who owes you the most</p>
                <span className="text-xs font-medium text-brand-600">
                  Overdue first
                </span>
              </div>
              <ul className="mt-1.5 divide-y divide-slate-200 text-xs">
                {[
                  ["Shree Ganesh Traders", "12 days overdue", "₹18,400", true],
                  ["Mehta Electricals", "5 days overdue", "₹14,200", true],
                  ["Kaveri Textiles", "Due in 2 days", "₹9,850", false],
                ].map(([name, when, amount, late]) => (
                  <li key={name} className="flex items-center justify-between py-1.5">
                    <div>
                      <p className="font-semibold">{name}</p>
                      <p className={late ? "text-red-700" : "text-slate-600"}>
                        {when}
                      </p>
                    </div>
                    <span className="text-sm font-semibold tabular-nums">
                      {amount}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
            {[
              ["INV-2048 · Rajesh Hardware", "UPI", "Paid", pill.paid, "₹12,600"],
              ["INV-2047 · Patel Stationery", "Cash", "Part paid", pill.part, "₹4,850"],
            ].map(([bill, method, status, style, amount]) => (
              <div key={bill} className="flex items-center justify-between gap-2 py-1">
                <span className="font-semibold">{bill}</span>
                <span className="flex items-center gap-3">
                  <span className="hidden text-slate-600 sm:inline">{method}</span>
                  <span className={`rounded px-2 py-0.5 font-medium ${style}`}>
                    {status}
                  </span>
                  <span className="font-semibold tabular-nums">{amount}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Note
        dark
        icon={ReceiptText}
        title="INV-2048 marked paid"
        text="Stock updated with the bill"
        className="absolute -bottom-6 -left-4 z-10 hidden sm:flex"
      />
      <figcaption className="sr-only">
        Example dashboard with sample figures
      </figcaption>
    </figure>
  );
}

function InvoicePicture() {
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3.5">
        <span className="text-sm font-semibold text-brand-950">
          New invoice · INV-2051
        </span>
        <span className="flex gap-2 text-xs font-medium">
          <span className="rounded-md bg-brand-700 px-2.5 py-1 text-white">
            GST tax invoice
          </span>
          <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-slate-600">
            Bill of supply
          </span>
        </span>
      </div>
      <div className="flex flex-col gap-4 p-5 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className={tile}>
            <p className="text-xs text-slate-600">Customer</p>
            <p className="font-semibold text-brand-950">Mehta Electricals</p>
            <p className="text-xs text-slate-600">GSTIN 32AABCM4821K1Z5</p>
          </div>
          <div className={tile}>
            <p className="text-xs text-slate-600">Due date</p>
            <p className="font-semibold text-brand-950">20 Dec 2026</p>
            <p className="text-xs text-slate-600">In 14 days</p>
          </div>
        </div>
        <table className="w-full overflow-hidden rounded-lg text-left">
          <thead className="bg-slate-50 text-xs text-slate-600">
            <tr>
              <th className="px-3.5 py-2 font-medium">Item</th>
              <th className="px-3.5 py-2 text-right font-medium">Qty</th>
              <th className="px-3.5 py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 border-y border-slate-200">
            {[
              ["Copper cable 2.5mm (coil)", 6, "₹12,000"],
              ["MCB distribution box", 2, "₹4,500"],
              ["Panel installation", 1, "₹2,000"],
            ].map(([item, qty, amount]) => (
              <tr key={item}>
                <td className="px-3.5 py-2.5 font-medium text-brand-950">{item}</td>
                <td className="px-3.5 py-2.5 text-right tabular-nums text-slate-600">{qty}</td>
                <td className="px-3.5 py-2.5 text-right font-medium tabular-nums">{amount}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <dl className="min-w-56 space-y-1 text-slate-600">
            <div className="flex justify-between gap-8"><dt>Taxable value</dt><dd className="tabular-nums">₹18,500.00</dd></div>
            <div className="flex justify-between gap-8"><dt>CGST 9% + SGST 9%</dt><dd className="tabular-nums">₹3,330.00</dd></div>
            <div className="flex justify-between gap-8 border-t border-slate-200 pt-1 text-base font-bold text-brand-950"><dt>Total</dt><dd className="tabular-nums">₹21,830.00</dd></div>
          </dl>
          <div className="flex items-center gap-3">
            <span className="grid h-14 w-14 place-items-center rounded-lg border border-slate-200 text-brand-950" title="UPI QR">
              <QrCode size={34} aria-hidden="true" />
            </span>
            <span className="inline-flex items-center gap-2 rounded-lg bg-brand-950 px-4 py-2.5 text-sm font-semibold text-white">
              <Download size={16} aria-hidden="true" />
              Download PDF
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function PaymentsPicture() {
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
        <span className="text-sm font-semibold text-brand-950">Payments</span>
        <span className="flex gap-1.5 text-xs font-medium">
          <span className="rounded bg-brand-50 px-2 py-0.5 text-brand-700">UPI</span>
          <span className="rounded bg-amber-50 px-2 py-0.5 text-amber-800">Cash</span>
          <span className="rounded border border-slate-200 px-2 py-0.5 text-slate-700">Card</span>
        </span>
      </div>
      <div className="flex flex-col gap-4 p-5">
        <div className="grid grid-cols-3 gap-3">
          <Stat label="Paid in full" value="₹3,42,100" note="58 bills" />
          <Stat label="Part payments" value="₹71,450" note="21 bills" tone="text-brand-700" />
          <Stat label="Still to collect" value="₹28,900" note="9 bills" tone="text-red-700" />
        </div>
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 text-sm">
          {[
            ["INV-2048 · Rajesh Hardware", "UPI · Paid in full", "+₹12,600", "Balance ₹0", "text-emerald-700", "text-slate-600"],
            ["INV-2047 · Patel Stationery", "₹3,000 cash + ₹1,850 UPI", "+₹4,850", "Balance ₹3,150", "text-brand-700", "text-red-700"],
            ["INV-2044, 2045 · Verma Foods", "One UPI payment for 2 bills", "+₹8,200", "Balance ₹0", "text-emerald-700", "text-slate-600"],
          ].map(([bill, how, amount, balance, amountTone, balanceTone]) => (
            <li key={bill} className="flex items-center justify-between gap-3 p-3.5">
              <div>
                <p className="font-semibold text-brand-950">{bill}</p>
                <p className="text-xs text-slate-600">{how}</p>
              </div>
              <div className="text-right">
                <p className={`font-semibold tabular-nums ${amountTone}`}>{amount}</p>
                <p className={`text-xs tabular-nums ${balanceTone}`}>{balance}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function CustomerPicture() {
  return (
    <div className={`${card} grid overflow-hidden sm:grid-cols-12`}>
      <div className="flex flex-col gap-1.5 border-b border-slate-200 bg-slate-50 p-3 sm:col-span-5 sm:border-b-0 sm:border-r">
        <p className="px-2 py-1 text-xs text-slate-600">Customers</p>
        {[
          ["Shree Ganesh Traders", "₹18,400 due", true],
          ["Mehta Electricals", "₹14,200 due", false],
          ["Kaveri Textiles", "₹9,850 due", false],
        ].map(([name, due, selected]) => (
          <div
            key={name}
            className={`rounded-lg p-2.5 text-xs ${
              selected ? "border border-brand-300 bg-white shadow-sm" : ""
            }`}
          >
            <p className="font-semibold text-brand-950">{name}</p>
            <p className={`tabular-nums ${selected ? "text-red-700" : "text-slate-600"}`}>
              {due}
            </p>
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-4 p-5 sm:col-span-7">
        <div>
          <p className="font-bold text-brand-950">Shree Ganesh Traders</p>
          <p className="text-xs text-slate-600">Phone, email and GSTIN saved</p>
        </div>
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <p className="text-slate-600">Billed</p>
            <p className="text-sm font-semibold tabular-nums">₹1,42,800</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <p className="text-slate-600">Paid</p>
            <p className="text-sm font-semibold tabular-nums text-emerald-700">₹1,24,400</p>
          </div>
          <div className="rounded-lg border border-red-200 bg-red-50 p-2.5">
            <p className="text-red-700">Owes you</p>
            <p className="text-sm font-semibold tabular-nums text-red-700">₹18,400</p>
          </div>
        </div>
        <div className="space-y-2 border-t border-slate-200 pt-3 text-xs">
          <p className="text-slate-600">Bills</p>
          <p className="flex justify-between"><span>INV-2039 · 18 Nov 2026</span><span className="font-semibold tabular-nums text-red-700">₹18,400 overdue</span></p>
          <p className="flex justify-between"><span>INV-2012 · 4 Nov 2026</span><span className="font-semibold tabular-nums text-emerald-700">₹32,000 paid</span></p>
        </div>
      </div>
    </div>
  );
}

function ReminderPicture() {
  return (
    <div className={`${card} overflow-hidden`}>
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
        <span className="flex items-center gap-2 text-sm font-semibold text-brand-950">
          <MailCheck size={18} className="text-brand-600" aria-hidden="true" />
          Payment reminder
        </span>
        <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
          Automatic
        </span>
      </div>
      <div className="flex flex-col gap-4 p-5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
          <div>
            <p className="font-semibold text-brand-950">Shree Ganesh Traders</p>
            <p className="text-xs text-slate-600">INV-2039 · Due 12 days ago</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-600">Balance due</p>
            <p className="text-lg font-bold tabular-nums text-red-700">₹18,400</p>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 p-4 text-slate-600">
          <p className="mb-1 text-xs font-semibold text-brand-950">
            Reminder: invoice INV-2039 for ₹18,400
          </p>
          <p>
            A reminder that invoice INV-2039 for ₹18,400 was due on 24 Nov
            2026. Please let us know once it&apos;s paid.
          </p>
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-xs font-medium">
          <span className="flex items-center gap-1.5 text-emerald-700">
            <span className="h-2 w-2 rounded-full bg-emerald-600" />
            Sent 3 days before the due date
          </span>
          <span className="flex items-center gap-1.5 text-brand-700">
            <span className="h-2 w-2 rounded-full bg-brand-600" />
            Every email is kept in the history
          </span>
        </div>
      </div>
    </div>
  );
}

const showcases = [
  {
    label: "01 · Invoices",
    title: "GST bills ready in seconds.",
    text: "Pick a saved customer, add products or services, and Balnex works out CGST and SGST, or IGST for other states. Download the PDF or share it straight away.",
    points: [
      "GST tax invoices, bills of supply and non-GST bills",
      "A UPI QR for the balance due on every bill",
      "Quotations that turn into bills in one step",
    ],
    picture: InvoicePicture,
  },
  {
    label: "02 · Payments",
    title: "Full or part, every rupee is counted.",
    text: "Record UPI, cash and card payments against any bill. When a customer pays in parts, Balnex keeps the balance up to date.",
    points: [
      "Split one payment between cash and UPI",
      "Record one payment across several bills",
    ],
    picture: PaymentsPicture,
  },
  {
    label: "03 · Customers",
    title: "Every customer's account at a glance.",
    text: "Each customer's bills and payments sit together, so you can see what they were billed, what they've paid and what's still overdue.",
    picture: CustomerPicture,
  },
  {
    label: "04 · Reminders",
    title: "Follow up on time, without awkward calls.",
    text: "Send polite email reminders yourself on any plan. Pro and Premium can send them automatically around the due date.",
    picture: ReminderPicture,
  },
];

const steps = [
  ["Add customers", "Save their name, phone number, email and GSTIN if they have one."],
  ["Create bills", "Add products or services, choose the bill type and set the due date."],
  ["Record payments", "Record full or part payments by UPI, cash or card as money comes in."],
  ["Follow up", "See who's overdue, then send or schedule an email reminder."],
];

function FeatureCard({ icon: Icon, title, text, tone = "light", className = "", children }) {
  const tones = {
    light: "border border-slate-200 bg-white",
    soft: "border border-slate-200 bg-slate-50",
    tint: "border border-brand-200 bg-brand-50",
    dark: "bg-brand-950 text-white",
    teal: "bg-brand-900 text-white",
  };
  const dark = tone === "dark" || tone === "teal";
  return (
    <article className={`flex flex-col justify-between gap-5 rounded-xl p-6 ${tones[tone]} ${className}`}>
      <div className="flex flex-col gap-2">
        {Icon && (
          <Icon
            size={24}
            className={dark ? "text-marigold-400" : "text-brand-600"}
            aria-hidden="true"
          />
        )}
        <h3 className={`text-lg font-semibold ${dark ? "text-white" : "text-brand-950"}`}>
          {title}
        </h3>
        <p className={`text-sm leading-relaxed ${dark ? "text-brand-200" : "text-slate-600"}`}>
          {text}
        </p>
      </div>
      {children}
    </article>
  );
}

// Logo shapes from Simple Icons (simpleicons.org). The logos are Google's
// and Apple's trademarks.
const stores = [
  {
    name: "Google Play",
    path: "M22.018 13.298l-3.919 2.218-3.515-3.493 3.543-3.521 3.891 2.202a1.49 1.49 0 0 1 0 2.594zM1.337.924a1.486 1.486 0 0 0-.112.568v21.017c0 .217.045.419.124.6l11.155-11.087L1.337.924zm12.207 10.065l3.258-3.238L3.45.195a1.466 1.466 0 0 0-.946-.179l11.04 10.973zm0 2.067l-11 10.933c.298.036.612-.016.906-.183l13.324-7.54-3.23-3.21z",
  },
  {
    name: "App Store",
    path: "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701",
  },
];

/**
 * The phone app isn't in either store yet, so these aren't links. When it
 * is, give each store its link here.
 */
function AppBadges({ className = "" }) {
  return (
    <div className={`flex flex-wrap items-center gap-2.5 ${className}`}>
      {stores.map((store) => (
        <span
          key={store.name}
          className="inline-flex min-h-12 items-center gap-2.5 rounded-lg border border-brand-800 bg-brand-900 px-3.5 py-1.5 text-white"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6 shrink-0 fill-white" aria-hidden="true">
            <path d={store.path} />
          </svg>
          <span className="leading-tight">
            <span className="block text-[11px] text-brand-200">Coming soon to</span>
            <span className="block text-sm font-semibold">{store.name}</span>
          </span>
        </span>
      ))}
    </div>
  );
}

function AgentIcon() {
  return (
    <span className="text-marigold-400">
      <BalnexAgent size={30} />
    </span>
  );
}

export default function LandingPage() {
  const signedIn = Boolean(localStorage.getItem("balnex_token"));
  const start = signedIn ? "/dashboard" : "/register";
  const startLabel = signedIn ? "Open dashboard" : "Start your 7-day free trial";
  // A festival from the admin panel changes the colours of this page only.
  const { theme, offer } = useFestival();

  return (
    <div className="bg-white text-brand-950" data-festival={theme?.key}>
      <div className="relative bg-brand-950 bg-[linear-gradient(to_right,rgb(255_255_255/0.035)_1px,transparent_1px),linear-gradient(to_bottom,rgb(255_255_255/0.035)_1px,transparent_1px)] bg-[size:48px_48px] text-white">
        <FestivalDecor festival={theme?.key} />
        <FestivalBanner theme={theme} offer={offer} />
        <Navbar />

        <section className="relative px-4 pb-24 pt-12 sm:px-6 md:pt-16">
          <div className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-12 lg:gap-10">
            <div className="flex flex-col items-start gap-5 lg:col-span-5">
              <span className="rounded-full border border-brand-800 bg-brand-900 px-3 py-1 text-xs font-semibold uppercase tracking-[0.08em] text-marigold-300">
                Billing and payments for Indian shops
              </span>
              <h1 className="text-4xl font-bold leading-[1.1] tracking-tight text-balance md:text-[3.25rem]">
                Know what your business earns. And what&apos;s still yours.
              </h1>
              <p className="max-w-prose text-lg leading-relaxed text-brand-200">
                Every bill, every payment and every rupee still to collect,
                together in one simple place.
              </p>
              <div className="flex flex-wrap gap-3 pt-1">
                <Link to={start} className={buttonClass("accent", "min-h-12 px-5 text-base")}>
                  {startLabel}
                  <ArrowRight size={18} aria-hidden="true" />
                </Link>
                <a
                  href="#product"
                  className="inline-flex min-h-12 items-center rounded-lg border border-brand-800 bg-brand-900 px-5 font-semibold text-white hover:bg-brand-800"
                >
                  See how it works
                </a>
              </div>
              <p className="flex items-center gap-2 text-sm text-brand-200">
                <ShieldCheck size={18} className="text-marigold-400" aria-hidden="true" />
                No card needed · Built for GST and UPI
              </p>
              <div className="pt-2">
                <p className="mb-2 text-sm text-brand-200">
                  Phone apps for Android and iPhone are on the way.
                </p>
                <AppBadges />
              </div>
            </div>
            <div className="lg:col-span-7">
              <HeroDashboard />
              <p className="mt-10 text-center text-sm text-brand-300 sm:mt-12">
                Example figures
              </p>
            </div>
          </div>
        </section>
      </div>

      <main>
        <section id="product" className="scroll-mt-24 bg-slate-50 px-4 py-20 sm:px-6 md:py-28">
          <div className="mx-auto max-w-6xl">
            <div className="mb-16 max-w-2xl">
              <Eyebrow className="mb-2">A look inside</Eyebrow>
              <h2 className={sectionTitle}>
                Your whole billing day. One clear picture.
              </h2>
            </div>
            <div className="flex flex-col gap-20 md:gap-24">
              {showcases.map(({ label, title, text, points, picture: Picture }, index) => (
                <div key={label} className="grid items-center gap-8 lg:grid-cols-12 lg:gap-12">
                  <div className={`flex flex-col gap-4 lg:col-span-5 ${index % 2 ? "lg:order-2" : ""}`}>
                    <Eyebrow>{label}</Eyebrow>
                    <h3 className="text-2xl font-bold tracking-tight text-balance md:text-[1.75rem]">
                      {title}
                    </h3>
                    <p className="leading-relaxed text-slate-600">{text}</p>
                    {points && (
                      <ul className="flex flex-col gap-2 pt-1 text-sm">
                        {points.map((point) => (
                          <li key={point} className="flex items-center gap-2">
                            <CheckCircle2 size={18} className="shrink-0 text-brand-600" aria-hidden="true" />
                            {point}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div className={`lg:col-span-7 ${index % 2 ? "lg:order-1" : ""}`}>
                    <Picture />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="features" className="scroll-mt-24 border-y border-slate-200 bg-white px-4 py-20 sm:px-6 md:py-28">
          <div className="mx-auto max-w-6xl">
            <div className="mb-12 max-w-2xl">
              <Eyebrow className="mb-2">Built for the daily work</Eyebrow>
              <h2 className={sectionTitle}>Everything connected. Nothing complicated.</h2>
            </div>

            <div className="grid gap-4 md:grid-cols-12">
              <FeatureCard
                icon={FileText}
                tone="soft"
                title="Bills and invoices"
                text="Create itemised bills with products or services, download PDFs, and see what's paid, part paid or overdue."
                className="md:col-span-7"
              >
                <div className="flex flex-wrap gap-2 text-xs font-medium">
                  <span className={`rounded-md px-3 py-1 ${pill.paid}`}>Paid · ₹12,600</span>
                  <span className={`rounded-md px-3 py-1 ${pill.part}`}>Part paid · ₹4,850</span>
                  <span className={`rounded-md px-3 py-1 ${pill.overdue}`}>Overdue · ₹18,400</span>
                </div>
              </FeatureCard>

              <FeatureCard
                icon={BadgeCheck}
                tone="dark"
                title="Ready for GST"
                text="Check a customer's GSTIN, and Balnex splits the tax into CGST and SGST, or IGST for another state."
                className="md:col-span-5"
              >
                <div className="flex justify-between rounded-lg border border-brand-800 bg-brand-900 p-3 text-xs">
                  <span className="text-brand-200">GSTIN 32AABCM4821K1Z5</span>
                  <span className="font-semibold text-marigold-300">Active</span>
                </div>
              </FeatureCard>

              <FeatureCard
                icon={QrCode}
                title="UPI QR on bills"
                text="Each bill can show a UPI QR for the balance due, so customers can pay straight from their phone."
                className="md:col-span-4"
              />
              <FeatureCard
                icon={Split}
                title="Split payments"
                text="Take part in cash and part by UPI, or record one payment for several bills, with one receipt."
                className="md:col-span-4"
              >
                <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-slate-100">
                  <span className="w-3/5 bg-brand-600" />
                  <span className="w-1/4 bg-marigold-400" />
                  <span className="w-1/6 bg-brand-950" />
                </div>
              </FeatureCard>
              <FeatureCard
                icon={FileSignature}
                title="Quotations"
                text="Send a quotation with a valid-till date, then turn it into a bill when the customer agrees."
                className="md:col-span-4"
              />

              <FeatureCard
                icon={Users}
                title="Customers and dues"
                text="Every unpaid balance is grouped by customer, with the largest overdue amounts first."
                className="md:col-span-4"
              >
                <div className="flex justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold">
                  <span>Shree Ganesh Traders</span>
                  <span className="tabular-nums text-red-700">₹18,400</span>
                </div>
              </FeatureCard>
              <FeatureCard
                icon={MailCheck}
                tone="tint"
                title="Email reminders"
                text="Send reminders yourself, or let Pro and Premium send them around the due date. Every email is kept in the history."
                className="md:col-span-4"
              >
                <span className="flex items-center gap-1.5 text-xs font-semibold text-brand-700">
                  <Check size={16} aria-hidden="true" />
                  3 days before the due date, by default
                </span>
              </FeatureCard>
              <FeatureCard
                icon={Package}
                title="Stock"
                text="Stock goes down when a product is billed, and comes back if the bill is cancelled."
                className="md:col-span-4"
              >
                <div className="flex gap-2 text-xs font-medium">
                  <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 tabular-nums">−6 when billed</span>
                  <span className="rounded bg-emerald-50 px-2 py-0.5 tabular-nums text-emerald-700">+6 if cancelled</span>
                </div>
              </FeatureCard>

              <FeatureCard
                icon={FileSpreadsheet}
                tone="soft"
                title="GSTR-1 report"
                text="See a month or quarter's B2B, B2C, HSN and document totals, and download them as an Excel file for your GST filing."
                className="md:col-span-6"
              >
                <div className="flex flex-wrap gap-1.5 text-xs font-medium">
                  {["b2b", "b2cl", "b2cs", "hsn", "docs"].map((sheet) => (
                    <span key={sheet} className="rounded border border-slate-200 bg-white px-2 py-0.5">
                      {sheet}
                    </span>
                  ))}
                </div>
              </FeatureCard>
              <FeatureCard
                icon={AgentIcon}
                tone="teal"
                title="The Balnex agent"
                text="Ask how to use Balnex. On Pro and Premium, it can also answer questions about your shop's sales and dues."
                className="md:col-span-6"
              >
                <div className="rounded-lg border border-brand-800 bg-brand-950/60 p-2.5 text-xs text-brand-200">
                  “Who owes me the most?”
                </div>
              </FeatureCard>

              <FeatureCard
                icon={BarChart3}
                tone="soft"
                title="Dashboard and reports"
                text="See this month's sales, collections, payment methods and overdue bills at a glance."
                className="md:col-span-12"
              />
            </div>
          </div>
        </section>

        <section id="how-it-works" className="scroll-mt-24 bg-slate-50 px-4 py-20 sm:px-6 md:py-28">
          <div className="mx-auto max-w-6xl">
            <div className="mb-14 max-w-2xl">
              <Eyebrow className="mb-2">How it works</Eyebrow>
              <h2 className={sectionTitle}>From the first bill to the last payment.</h2>
            </div>
            <ol className="grid gap-8 md:grid-cols-4">
              {steps.map(([title, text], index) => (
                <li key={title} className="relative flex flex-col gap-3 pl-12 md:pl-0">
                  <div className="md:flex md:items-center md:gap-3">
                    <span
                      className={`absolute left-0 top-0 grid h-9 w-9 shrink-0 place-items-center rounded-full text-sm font-bold tabular-nums text-white md:static ${
                        index === steps.length - 1 ? "bg-brand-600" : "bg-brand-950"
                      }`}
                    >
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    {index < steps.length - 1 && (
                      <span className="hidden h-px flex-1 bg-slate-300 md:block" />
                    )}
                  </div>
                  <h3 className="font-semibold">{title}</h3>
                  <p className="text-sm leading-relaxed text-slate-600">{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <PricingSection />

        <section className="border-t border-brand-800 bg-brand-900 px-4 py-16 text-white sm:px-6 md:py-24">
          <div className="mx-auto flex max-w-6xl flex-col justify-between gap-8 rounded-2xl border border-brand-800 bg-brand-950 p-8 md:p-12 lg:flex-row lg:items-center">
            <div className="flex max-w-2xl flex-col gap-3">
              <h2 className="text-3xl font-bold tracking-tight text-balance md:text-4xl">
                Spend less time chasing payments, and more time on your shop.
              </h2>
              <p className="text-lg text-brand-200">
                Bring your bills, payments and customer balances together with
                Balnex.
              </p>
            </div>
            <Link to={start} className={buttonClass("accent", "min-h-12 shrink-0 px-6 text-base")}>
              {startLabel}
              <ArrowRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-brand-800 bg-brand-950 px-4 py-12 text-white sm:px-6">
        <div className="mx-auto max-w-6xl">
          <div className="grid gap-8 border-b border-brand-800 pb-10 md:grid-cols-12">
            <div className="flex flex-col gap-3 md:col-span-8">
              <BrandMark inverse />
              <p className="max-w-sm text-sm text-brand-200">
                Bills, payments, customer balances and reminders for shops and
                small businesses in India.
              </p>
              <AppBadges className="pt-2" />
            </div>
            <nav aria-label="Footer" className="flex flex-col gap-2.5 text-sm md:col-span-4">
              <p className="text-xs font-semibold uppercase tracking-wider">Product</p>
              {[
                ["Features", "#features"],
                ["How it works", "#how-it-works"],
                ["Pricing", "#pricing"],
                ["Privacy policy", "/privacy"],
              ].map(([label, href]) => (
                <a key={href} href={href} className="text-brand-200 hover:text-white">
                  {label}
                </a>
              ))}
            </nav>
          </div>
          <p className="pt-6 text-sm text-brand-200">
            © {new Date().getFullYear()} Balnex
          </p>
        </div>
      </footer>
    </div>
  );
}
