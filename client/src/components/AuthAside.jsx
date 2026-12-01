import { Check } from "lucide-react";
import { Link } from "react-router-dom";
import { BrandMark } from "./ui";

const points = [
  "Bill customers and track what they still owe",
  "Record cash, UPI, card and bank payments",
  "Send payment reminders by email",
];

// The brand panel beside the sign-in forms on large screens.
export default function AuthAside() {
  return (
    <section className="hidden min-h-screen flex-col justify-between bg-brand-950 p-12 text-white lg:flex xl:p-16">
      <Link to="/" aria-label="Balnex home" className="self-start">
        <BrandMark inverse />
      </Link>

      <div className="max-w-md">
        <p className="text-4xl font-bold leading-tight tracking-tight text-balance">
          Know what came in today, and who still owes you.
        </p>
        <ul className="mt-8 space-y-4">
          {points.map((point) => (
            <li key={point} className="flex gap-3 text-base text-brand-100">
              <Check
                size={20}
                className="mt-0.5 shrink-0 text-marigold-400"
                aria-hidden="true"
              />
              {point}
            </li>
          ))}
        </ul>
      </div>

      <p className="text-sm text-brand-200">
        © {new Date().getFullYear()} Balnex
      </p>
    </section>
  );
}
