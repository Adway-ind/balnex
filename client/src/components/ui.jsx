import { useEffect, useState } from "react";
import { AlertCircle, ChevronLeft, ChevronRight } from "lucide-react";
import { shopInitials } from "../lib/shopBrand";

const BUTTON_STYLES = {
  primary:
    "bg-brand-700 text-white hover:bg-brand-800 disabled:hover:bg-brand-700",
  accent:
    "bg-marigold-400 text-brand-950 hover:bg-marigold-300 disabled:hover:bg-marigold-400",
  secondary:
    "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50",
};

// Also used for links that look like buttons.
export const buttonClass = (variant = "primary", extra = "") =>
  `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${BUTTON_STYLES[variant]} ${extra}`;

export function Button({ variant, className, ...props }) {
  return (
    <button
      type="button"
      className={buttonClass(variant, className)}
      {...props}
    />
  );
}

function BalnexIcon({ inverse = false, className = "h-8 w-8" }) {
  return (
    <svg viewBox="0 0 32 32" className={`${className} shrink-0`} aria-hidden="true">
      <rect
        width="32"
        height="32"
        rx="8"
        className={inverse ? "fill-white" : "fill-brand-700"}
      />
      <path
        d="M9 8h14M9 13h14M9 18h8"
        strokeWidth="2.5"
        strokeLinecap="round"
        className={inverse ? "stroke-brand-800" : "stroke-white"}
      />
      <circle cx="22" cy="22" r="4" className="fill-marigold-400" />
    </svg>
  );
}

function ShopLogo({ name, logo, inverse }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [logo]);

  if (logo && !failed) {
    return (
      <img
        src={logo}
        alt=""
        onError={() => setFailed(true)}
        className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain"
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-xs font-bold ${
        inverse ? "bg-white text-brand-950" : "bg-brand-700 text-white"
      }`}
    >
      {shopInitials(name)}
    </span>
  );
}

/**
 * The shop's logo and name, with "Powered by Balnex" under it. Shows the
 * Balnex mark until the shop loads, or if it has no name.
 */
export function ShopMark({ shop, inverse = false }) {
  if (!shop?.name) return <BrandMark inverse={inverse} />;

  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <ShopLogo name={shop.name} logo={shop.logo} inverse={inverse} />
      <span className="min-w-0">
        <span
          title={shop.name}
          className={`block truncate text-base font-bold leading-tight ${
            inverse ? "text-white" : "text-brand-950"
          }`}
        >
          {shop.name}
        </span>
        <span
          className={`flex items-center gap-1 text-[11px] leading-4 ${
            inverse ? "text-brand-300" : "text-slate-500"
          }`}
        >
          <BalnexIcon inverse={inverse} className="h-3 w-3" />
          Powered by Balnex
        </span>
      </span>
    </span>
  );
}

export function BrandMark({ inverse = false }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <BalnexIcon inverse={inverse} />
      <span
        className={`text-xl font-bold tracking-tight ${
          inverse ? "text-white" : "text-brand-950"
        }`}
      >
        Balnex
      </span>
    </span>
  );
}

export function PageHeader({ title, description, children }) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-sm text-slate-600">{description}</p>
        )}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}

export function Panel({ title, description, action, children, className = "" }) {
  return (
    <section
      className={`rounded-xl border border-slate-200 bg-white ${className}`}
    >
      {title && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-950">{title}</h2>
            {description && (
              <p className="mt-0.5 text-sm text-slate-600">{description}</p>
            )}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function ErrorMessage({ children, onRetry }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"
    >
      <AlertCircle size={18} className="shrink-0" />
      <span className="min-w-0 flex-1">{children}</span>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="min-h-11 rounded-lg px-3 font-semibold underline"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="px-5 py-12 text-center">
      <p className="text-sm font-semibold text-slate-900">{title}</p>
      {children && (
        <div className="mx-auto mt-1 max-w-sm text-sm text-slate-600">
          {children}
        </div>
      )}
    </div>
  );
}

const STATUS_STYLES = {
  Paid: "bg-emerald-50 text-emerald-800",
  Partial: "bg-sky-50 text-sky-800",
  Unpaid: "bg-amber-50 text-amber-900",
  Overdue: "bg-rose-50 text-rose-800",
  Cancelled: "bg-slate-100 text-slate-700",
};

export function StatusBadge({ status }) {
  return (
    <span
      className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${
        STATUS_STYLES[status] || STATUS_STYLES.Cancelled
      }`}
    >
      {status}
    </span>
  );
}

/** Page controls under a long list. Pass what usePaged returns. */
export function Pagination({ paged, label = "rows", className = "" }) {
  const { page, totalPages, setPage, from, to, total } = paged;
  if (!total) return null;

  const go = (next) => {
    setPage(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const arrow =
    "inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <nav
      aria-label="Pages"
      className={`flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/40 px-6 py-3 text-xs text-slate-500 ${className}`}
    >
      <span>
        Showing {from}–{to} of {total} {label}
      </span>
      {totalPages > 1 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            className={arrow}
            onClick={() => go(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span className="min-w-20 text-center font-medium text-slate-700">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            className={arrow}
            onClick={() => go(page + 1)}
            disabled={page >= totalPages}
            aria-label="Next page"
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </nav>
  );
}
