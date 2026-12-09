import { useEffect, useRef, useState } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import api from "../services/api";
import { apiError, formatMoney } from "../lib/shop";
import { ErrorMessage } from "./ui";

/**
 * The shop's saved services, each with Edit and Delete. Deleting one keeps
 * old invoices as they are: the API only hides the service.
 */
export default function ManageServices({ services, onClose, onEdit, onDeleted }) {
  const [problem, setProblem] = useState("");
  const [busyId, setBusyId] = useState(null);
  const closeButton = useRef(null);

  useEffect(() => {
    closeButton.current?.focus();
  }, []);

  const remove = async (service) => {
    if (busyId) return;
    if (
      !window.confirm(
        `Delete the service "${service.name}"? Invoices that already have it won't change.`,
      )
    ) {
      return;
    }

    setBusyId(service.id);
    setProblem("");
    try {
      await api.delete(`/services/${service.id}`);
      onDeleted(service);
    } catch (err) {
      setProblem(apiError(err, "Unable to delete the service."));
    } finally {
      setBusyId(null);
    }
  };

  const sorted = [...services].sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 sm:p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="manage-services-title"
        className="h-full w-full max-w-lg overflow-y-auto bg-white sm:h-auto sm:max-h-[92dvh] sm:rounded-xl"
      >
        <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
          <h3
            id="manage-services-title"
            className="text-lg font-semibold text-slate-950"
          >
            Saved services
          </h3>
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            disabled={Boolean(busyId)}
            aria-label="Close saved services"
            className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
          >
            <X size={20} />
          </button>
        </header>

        <div className="space-y-3 p-5">
          {problem && <ErrorMessage>{problem}</ErrorMessage>}

          {sorted.length === 0 ? (
            <p className="text-sm text-slate-700">No services yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
              {sorted.map((service) => (
                <li
                  key={service.id}
                  className="flex items-center justify-between gap-2 py-2 pl-3 pr-1"
                >
                  <div className="min-w-0">
                    <p className="truncate font-medium text-slate-950">
                      {service.name}
                    </p>
                    <p className="text-sm text-slate-600">
                      {service.default_price === null ||
                      service.default_price === undefined
                        ? "Price entered on each invoice"
                        : formatMoney(service.default_price)}
                      {", "}
                      GST {Number(service.default_tax_rate) || 0}%
                    </p>
                  </div>
                  <div className="flex shrink-0">
                    <button
                      type="button"
                      onClick={() => onEdit(service)}
                      disabled={Boolean(busyId)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
                    >
                      <Pencil size={16} aria-hidden="true" />
                      Edit
                      <span className="sr-only">{service.name}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => remove(service)}
                      disabled={Boolean(busyId)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-rose-800 hover:bg-rose-50"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                      {busyId === service.id ? "Deleting..." : "Delete"}
                      <span className="sr-only">{service.name}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
