import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { getPendingBalance } from "../lib/shareInvoice";
import { apiError, formatMoney } from "../lib/shop";
import { Button, ErrorMessage } from "./ui";

const ACTIONS = {
  share: "Share on WhatsApp",
  download: "Download PDF",
  print: "Print invoice",
  email: "Send email",
};

/**
 * Show what the customer owes before an invoice is sent or shared, and let the
 * user choose whether the customer sees it.
 *
 * `onConfirm` runs during the click, so it can open a print window.
 */
export default function SendOptions({
  invoice,
  action,
  recipient,
  onConfirm,
  onClose,
}) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [show, setShow] = useState(true);
  const dialog = useRef(null);

  useEffect(() => {
    // Ignore the reply if this has closed.
    let active = true;

    getPendingBalance(invoice.id)
      .then((balance) => active && setPending(balance))
      .catch((err) => {
        if (active) {
          setError(apiError(err, "Unable to check the pending balance."));
        }
      });

    return () => {
      active = false;
    };
  }, [invoice.id, attempt]);

  useEffect(() => {
    const opener = document.activeElement;
    dialog.current?.showModal();
    return () => opener?.focus?.();
  }, []);

  const hasOthers = Boolean(pending?.other_count);
  const rows = pending
    ? [
        ["This invoice", pending.this_invoice],
        ...(hasOthers
          ? [
              [
                `Other unpaid invoices (${pending.other_count})`,
                pending.other_invoices,
              ],
            ]
          : []),
      ]
    : [];

  return (
    <dialog
      ref={dialog}
      aria-labelledby="send-options-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl bg-white p-0 text-slate-900 backdrop:bg-slate-950/50"
    >
      <header className="flex items-center justify-between border-b border-slate-200 py-2 pl-5 pr-2">
        <h2 id="send-options-title" className="text-lg font-semibold">
          {ACTIONS[action]}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100"
        >
          <X size={20} />
        </button>
      </header>

      <div className="space-y-4 p-5">
        <div className="break-words text-sm text-slate-700">
          <p>
            {[invoice.customer_name, invoice.invoice_number]
              .filter(Boolean)
              .join(", ")}
          </p>
          {recipient && <p>To: {recipient}</p>}
        </div>

        {error ? (
          <>
            <ErrorMessage
              onRetry={() => {
                setError("");
                setAttempt((current) => current + 1);
              }}
            >
              {error}
            </ErrorMessage>
            <p className="text-sm text-slate-700">
              You can continue without showing the pending balance.
            </p>
          </>
        ) : !pending ? (
          <p className="text-sm text-slate-600">
            Checking the pending balance...
          </p>
        ) : (
          <>
            <dl className="space-y-2 rounded-lg bg-slate-50 p-4 text-sm">
              {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4">
                  <dt className="text-slate-700">{label}</dt>
                  <dd className="font-medium">{formatMoney(value)}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4 border-t border-slate-300 pt-3 text-base font-bold">
                <dt>Total pending balance</dt>
                <dd>{formatMoney(pending.total)}</dd>
              </div>
            </dl>

            {hasOthers ? (
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border border-slate-300 p-3">
                <input
                  type="checkbox"
                  checked={show}
                  onChange={(event) => setShow(event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-brand-700"
                />
                <span>
                  <span className="block text-sm font-semibold">
                    Show pending balance to customer
                  </span>
                  <span className="block text-xs text-slate-600">
                    This doesn&apos;t change the invoice total or GST.
                  </span>
                </span>
              </label>
            ) : (
              <p className="text-sm text-slate-700">
                There are no other unpaid invoices to show.
              </p>
            )}
          </>
        )}
      </div>

      <footer className="flex flex-wrap justify-end gap-3 border-t border-slate-200 p-4">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          disabled={!pending && !error}
          onClick={() => onConfirm(!error && hasOthers && show)}
        >
          {error ? "Continue without it" : ACTIONS[action]}
        </Button>
      </footer>
    </dialog>
  );
}
