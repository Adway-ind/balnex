import { useState } from "react";
import { Link } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { BrandMark, buttonClass } from "../../components/ui";

const links = [
  { label: "Product", href: "#product" },
  { label: "Features", href: "#features" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Pricing", href: "#pricing" },
];

/** A floating dark menu bar that sits over the top of the main page. */
export default function Navbar() {
  const [open, setOpen] = useState(false);
  const signedIn = Boolean(localStorage.getItem("balnex_token"));
  const close = () => setOpen(false);

  const actions = signedIn ? (
    <Link to="/dashboard" className={buttonClass("accent")}>
      Open dashboard
    </Link>
  ) : (
    <>
      <Link
        to="/login"
        className="inline-flex min-h-11 items-center justify-center rounded-lg border border-brand-800 px-4 text-sm font-semibold text-white hover:bg-brand-950 md:border-0 md:text-brand-200 md:hover:bg-transparent md:hover:text-white"
      >
        Sign in
      </Link>
      <Link to="/register" className={buttonClass("accent")}>
        Start free trial
      </Link>
    </>
  );

  return (
    <header className="sticky top-0 z-50 px-4 pt-4 sm:px-6">
      <div className="mx-auto max-w-6xl">
        <div className="flex h-16 items-center justify-between gap-4 rounded-xl border border-brand-800 bg-brand-900/95 px-4 shadow-lg backdrop-blur-md sm:px-5">
          <Link
            to="/"
            aria-label="Balnex home"
            className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-marigold-400"
          >
            <BrandMark inverse />
          </Link>

          <nav aria-label="Main" className="hidden items-center gap-7 md:flex">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="text-sm font-medium text-brand-200 transition-colors hover:text-white"
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="hidden items-center gap-2 md:flex">{actions}</div>

          <button
            type="button"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="mobile-menu"
            onClick={() => setOpen((value) => !value)}
            className="grid h-11 w-11 place-items-center rounded-lg border border-brand-800 text-white md:hidden"
          >
            {open ? <X size={22} /> : <Menu size={22} />}
          </button>
        </div>

        {open && (
          <div
            id="mobile-menu"
            className="mt-2 rounded-xl border border-brand-800 bg-brand-900 p-4 shadow-2xl md:hidden"
          >
            <nav aria-label="Main" className="grid">
              {links.map((link) => (
                <a
                  key={link.href}
                  href={link.href}
                  onClick={close}
                  className="flex min-h-11 items-center rounded-lg px-3 font-semibold text-white hover:bg-brand-950"
                >
                  {link.label}
                </a>
              ))}
            </nav>
            <div className="mt-3 grid grid-cols-2 gap-2">{actions}</div>
          </div>
        )}
      </div>
    </header>
  );
}
