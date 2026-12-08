import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";
import { ArrowLeftRight, Check, LoaderCircle, Plus, X } from "lucide-react";
import api from "../services/api";
import { switchBusiness } from "../lib/businesses";
import { saveError, saveSafely } from "../lib/safeSave";
import { formatLimit } from "../lib/planUsage";
import PendingSave from "./PendingSave";
import { Button } from "./ui";

/**
 * Open or add another business on this login. One plan pays for them all,
 * and the plan sets how many there can be. Shown only when the login has more
 * than one business, or its plan allows another.
 */
export default function BusinessSwitcher({ collapsed, itemClass, textClass }) {
  const [info, setInfo] = useState(null);
  const [open, setOpen] = useState(false);

  const load = () =>
    api
      .get("/businesses")
      .then(({ data }) => setInfo(data?.data || null))
      .catch((error) => console.error("Businesses load error:", error));

  useEffect(() => {
    load();
  }, []);

  if (!info) return null;
  const count = info.businesses.length;
  if (count < 2 && info.limit !== null && info.limit < 2) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={collapsed ? "Switch business" : undefined}
        className={`${itemClass} w-full hover:bg-white/8 hover:text-white`}
      >
        <ArrowLeftRight size={19} className="shrink-0" aria-hidden="true" />
        <span className={`${textClass} min-w-0 flex-1 truncate text-left`}>
          {count > 1 ? "Switch business" : "Add a business"}
        </span>
      </button>

      {/* Outside the menu, which moves and would squeeze the dialog. */}
      {open &&
        createPortal(
          <BusinessDialog
            info={info}
            onClose={() => setOpen(false)}
            onAdded={load}
          />,
          document.body,
        )}
    </>
  );
}

function BusinessDialog({ info, onClose, onAdded }) {
  const [switching, setSwitching] = useState(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [added, setAdded] = useState(null);
  const inputRef = useRef(null);

  const { businesses, limit, used, plan_valid: planValid } = info;
  const hasRoom = limit === null || used < limit;

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === "Escape" && !busy && !switching) onClose();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, switching, onClose]);

  useEffect(() => {
    if (adding) inputRef.current?.focus();
  }, [adding]);

  const open = async (business) => {
    if (business.is_current) return onClose();
    setSwitching(business.id);
    setProblem("");
    try {
      await switchBusiness(business.id);
    } catch (error) {
      setProblem(saveError(error, "Unable to open that business. Try again."));
      setSwitching(null);
    }
    return undefined;
  };

  const finish = async (response) => {
    const business = response?.data?.data;
    if (!business?.id) return;
    setAdded(business);
    setName("");
    setAdding(false);
    await onAdded();
  };

  const add = async (event) => {
    event.preventDefault();
    const clean = name.replace(/\s+/g, " ").trim();
    if (!clean) {
      setProblem("Enter the business name.");
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      const response = await saveSafely("business", {
        path: "/businesses",
        label: `New business: ${clean}`,
        body: { name: clean },
      });
      await finish(response);
    } catch (error) {
      setProblem(
        saveError(
          error,
          "Balnex couldn't confirm this. Check your businesses before you try again.",
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 sm:p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="business-dialog-title"
        className="h-full w-full max-w-md overflow-y-auto bg-white text-slate-900 sm:h-auto sm:max-h-[92dvh] sm:rounded-xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
          <h3 id="business-dialog-title" className="text-lg font-semibold text-slate-950">
            Your businesses
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={busy || Boolean(switching)}
            aria-label="Close"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </header>

        <div className="space-y-4 p-5">
          <p className="text-sm text-slate-600">
            Each business has its own customers, invoices, stock and settings.
            One plan covers them all.
          </p>

          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {businesses.map((business) => (
              <li key={business.id}>
                <button
                  type="button"
                  onClick={() => open(business)}
                  disabled={Boolean(switching) || business.account_status !== "ACTIVE"}
                  aria-current={business.is_current ? "true" : undefined}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold text-slate-900">
                      {business.name}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {[
                        business.is_main && "Pays for the plan",
                        business.state_name,
                        business.account_status !== "ACTIVE" && "Suspended",
                      ]
                        .filter(Boolean)
                        .join(" · ") || "Business"}
                    </span>
                  </span>
                  {switching === business.id ? (
                    <LoaderCircle size={18} className="animate-spin text-brand-700" aria-label="Opening" />
                  ) : business.is_current ? (
                    <span className="flex items-center gap-1 text-xs font-semibold text-brand-700">
                      <Check size={16} aria-hidden="true" /> Open now
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-brand-700">Open</span>
                  )}
                </button>
              </li>
            ))}
          </ul>

          <p className="text-xs text-slate-500">
            {used} of {formatLimit(limit)} businesses on your plan.
          </p>

          {added && (
            <div role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
              {added.name} has been added.{" "}
              <button
                type="button"
                onClick={() => open({ ...added, is_current: false })}
                className="font-semibold underline"
              >
                Open it now
              </button>{" "}
              to set its GST number and details in Settings.
            </div>
          )}

          <PendingSave kind="business" onSaved={finish} />

          {problem && (
            <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
              {problem}
            </p>
          )}

          {!hasRoom || !planValid ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
              {!planValid
                ? "Your plan has ended. Renew it to add another business."
                : `Your plan includes ${formatLimit(limit)} ${limit === 1 ? "business" : "businesses"}.`}{" "}
              <Link to="/subscription" onClick={onClose} className="font-semibold text-brand-700 underline">
                {planValid ? "Upgrade your plan" : "See plans"}
              </Link>{" "}
              {planValid && "to add more."}
            </div>
          ) : adding ? (
            <form onSubmit={add} className="space-y-3">
              <label className="block text-sm font-medium text-slate-800">
                Business name
                <input
                  ref={inputRef}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={150}
                  disabled={busy}
                  className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
                />
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setAdding(false)} disabled={busy}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy}>
                  {busy && <LoaderCircle size={16} className="animate-spin" aria-hidden="true" />}
                  Add business
                </Button>
              </div>
            </form>
          ) : (
            <Button variant="secondary" className="w-full" onClick={() => setAdding(true)}>
              <Plus size={16} aria-hidden="true" /> Add a business
            </Button>
          )}
        </div>
      </section>
    </div>
  );
}
