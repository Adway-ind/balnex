import { useState } from "react";
import { Link } from "react-router-dom";
import { Menu, X } from "lucide-react";
import { BrandMark, buttonClass } from "../../components/ui";

const links = [
  { label: "Features", href: "#features" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Pricing", href: "#pricing" },
];

export default function Navbar() {
  const [open, setOpen] = useState(false);
  const signedIn = Boolean(localStorage.getItem("balnex_token"));
  const close = () => setOpen(false);

  const actions = signedIn ? (
    <Link to="/dashboard" className={buttonClass()}>
      Open dashboard
    </Link>
  ) : (
    <>
      <Link to="/login" className={buttonClass("secondary")}>
        Sign in
      </Link>
      <Link to="/register" className={buttonClass()}>
        Start free trial
      </Link>
    </>
  );

  return (
    <header className="sticky top-0 z-50 border-b border-slate-200 bg-white">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Link to="/" aria-label="Balnex home">
          <BrandMark />
        </Link>

        <nav aria-label="Main" className="hidden gap-8 md:flex">
          {links.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-slate-700 hover:text-brand-700"
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="hidden gap-2 md:flex">{actions}</div>

        <button
          type="button"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="mobile-menu"
          onClick={() => setOpen((value) => !value)}
          className="grid h-11 w-11 place-items-center rounded-lg md:hidden"
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {open && (
        <div
          id="mobile-menu"
          className="border-t border-slate-200 px-5 py-4 md:hidden"
        >
          <nav aria-label="Main" className="grid">
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={close}
                className="flex min-h-11 items-center font-medium text-slate-800"
              >
                {link.label}
              </a>
            ))}
          </nav>
          <div className="mt-3 grid gap-2">{actions}</div>
        </div>
      )}
    </header>
  );
}
