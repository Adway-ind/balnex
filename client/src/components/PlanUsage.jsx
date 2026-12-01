import { useState } from "react";
import { Link } from "react-router-dom";
import { TriangleAlert, X } from "lucide-react";

import { buttonClass, Panel } from "./ui";
import {
  describeLimit,
  describeUsage,
  describeWarning,
  getItems,
  getMostUrgent,
  getWarningId,
} from "../lib/planUsage";
import { getPlanTheme } from "../lib/plans";
import { usePlanUsage } from "../lib/usePlanUsage";

const LEVELS = {
  WARNING: {
    label: "Almost used",
    badge: "bg-amber-50 text-amber-900",
    bar: "bg-amber-600",
  },
  FULL: {
    label: "Limit reached",
    badge: "bg-rose-50 text-rose-800",
    bar: "bg-rose-700",
  },
};

/** What the shop has used. `action` is shown next to the title. */
export function UsagePanel({ usage, action }) {
  const items = getItems(usage);
  const trial = usage.limits_on && usage.is_trial;

  return (
    <Panel
      title={trial ? "What you've used in your trial" : "What you've used"}
      description={
        trial
          ? "Invoices, emails and GSTIN checks are totals for the whole trial. They don't reset."
          : undefined
      }
      action={action}
    >
      <ul className="grid gap-x-9 gap-y-7 p-5 sm:grid-cols-2 sm:p-6 xl:grid-cols-3">
        {items.map((item) => {
          const view = describeUsage(item, usage);
          const level = LEVELS[view.level];

          return (
            <li key={item.key}>
              <div className="flex min-h-7 items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-950">
                  {view.label}
                </h3>
                {level && (
                  <span
                    className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold ${level.badge}`}
                  >
                    {level.label}
                  </span>
                )}
              </div>
              <p className="mt-1 text-slate-600">
                <span className="text-2xl font-bold text-slate-950">
                  {view.used}
                </span>
                {item.limit !== null && ` of ${view.limit}`}
              </p>
              {item.limit !== null && (
                <div
                  aria-hidden="true"
                  className="mt-2 h-2 overflow-hidden rounded-full bg-slate-200"
                >
                  <div
                    className={`h-2 rounded-full ${level?.bar || "bg-brand-600"}`}
                    style={{ width: `${view.percent}%` }}
                  />
                </div>
              )}
              <p className="mt-2 text-sm text-slate-600">{view.note}</p>
            </li>
          );
        })}
      </ul>
      <p className="border-t border-slate-100 px-5 py-4 text-sm text-slate-600 sm:px-6">
        Reaching a limit never deletes or hides your records. You can still see
        them and record payments.
      </p>
    </Panel>
  );
}

/**
 * Explain a limit that has been reached, or show nothing. This doesn't stop
 * the user, because usage may have changed, and saving again is sometimes a
 * safe retry. The API decides. In a form, use `newTab` to keep what's entered.
 */
export function LimitNotice({ info, limit, newTab = false }) {
  const item = getItems(info?.usage).find(({ key }) => key === limit);
  // Pages already say when the plan has ended. These two still have a limit.
  const applies = info?.active || ["customers", "items"].includes(limit);

  if (item?.level !== "FULL" || !applies) return null;

  const { title, text, safe, action, next } = describeLimit(item, info);

  return (
    <section
      role="status"
      className="flex flex-col gap-4 rounded-xl border border-rose-200 bg-rose-50 p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <div>
        <p className="font-semibold text-rose-900">{title}</p>
        <p className="mt-1 text-sm text-rose-950">
          {text} {safe}
        </p>
      </div>
      {action && (
        <Link
          to="/subscription"
          target={newTab ? "_blank" : undefined}
          rel={newTab ? "noopener" : undefined}
          className={
            next
              ? `inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold ${getPlanTheme(next.plan_key).button}`
              : buttonClass("primary", "shrink-0")
          }
        >
          {newTab ? `${action} in a new tab` : action}
        </Link>
      )}
    </section>
  );
}

/** For forms. Explain this limit if it has been reached. */
export function PlanLimit({ limit }) {
  const { info } = usePlanUsage();
  return <LimitNotice info={info} limit={limit} newTab />;
}

const HIDDEN_KEY = "balnex_hidden_limit_warnings";

function getHidden() {
  try {
    const hidden = JSON.parse(localStorage.getItem(HIDDEN_KEY) || "[]");
    return Array.isArray(hidden) ? hidden : [];
  } catch {
    return [];
  }
}

/** The dashboard's most urgent limit. Users can hide it. */
export function UsageWarning() {
  const { info } = usePlanUsage();
  const [hidden, setHidden] = useState(getHidden);

  if (!info?.active) return null;

  const { usage, subscription } = info;
  const item = getMostUrgent(usage, subscription, hidden);
  if (!item) return null;

  const full = item.level === "FULL";
  const { title, text } = full
    ? describeLimit(item, info)
    : describeWarning(item, usage);

  const hide = () => {
    // Old warnings don't come back, so only keep the latest ones.
    const next = [...hidden, getWarningId(item, subscription)].slice(-20);
    setHidden(next);
    try {
      localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
    } catch {
      // It stays hidden until the page is opened again.
    }
  };

  return (
    <section
      role="status"
      className={`flex items-start gap-3 rounded-xl border p-4 ${
        full
          ? "border-rose-200 bg-rose-50 text-rose-950"
          : "border-amber-300 bg-amber-50 text-amber-950"
      }`}
    >
      <TriangleAlert size={22} aria-hidden="true" className="mt-0.5 shrink-0" />
      <div className="flex min-w-0 flex-1 flex-col gap-x-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="mt-0.5 text-sm">{text}</p>
        </div>
        <Link
          to="/subscription"
          className="inline-flex min-h-11 shrink-0 items-center text-sm font-semibold underline"
        >
          See usage
        </Link>
      </div>
      <button
        type="button"
        onClick={hide}
        aria-label="Hide this warning"
        className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg hover:bg-black/5"
      >
        <X size={20} />
      </button>
    </section>
  );
}
