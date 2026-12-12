import { useEffect, useState } from "react";
import { ChevronDown, LoaderCircle } from "lucide-react";

import api from "../services/api";
import TallyBalanceLines from "./TallyBalanceLines";
import { itemText } from "../lib/duesMessage";
import { apiError, formatDay, formatMoney, indiaToday, toDay } from "../lib/shop";

const OPENING = "OPENING_BALANCE";

/** What's due on one bill, and when. */
function dueText(bill, today) {
  const due = toDay(bill.due_date);
  if (!due) return "No due date";
  if (due < today) return `Was due ${formatDay(due)}`;
  return `Due ${formatDay(due)}`;
}

/** Items on a bill, or for a Tally opening balance, the Tally bills and receipts. */
function BillDetails({ bill }) {
  if (bill.invoice_type === OPENING) {
    return bill.tally_lines?.length ? (
      <TallyBalanceLines lines={bill.tally_lines} />
    ) : (
      <p className="text-xs text-slate-500">
        Balance brought from Tally. Import the Day Book to see its bills and
        receipts.
      </p>
    );
  }
  if (!bill.items?.length) {
    return <p className="text-xs text-slate-500">No items listed.</p>;
  }
  return (
    <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white text-xs">
      {bill.items.map((item, index) => (
        <li key={index} className="flex items-start justify-between gap-3 px-3 py-2">
          <span className="min-w-0 text-slate-700">{itemText(item)}</span>
          <span className="shrink-0 tabular-nums text-slate-500">
            {formatMoney(item.line_total)}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A customer's unpaid bills, for their profile: each with what's still owed,
 * and opening to show its items or, for a balance from Tally, the bills paid
 * and the cash receipts.
 */
export default function PendingBills({ customerId, outstanding }) {
  const [state, setState] = useState({ loading: true });
  const [open, setOpen] = useState(() => new Set());
  const owes = Number(outstanding || 0) > 0;

  useEffect(() => {
    if (!owes) return undefined;
    let live = true;
    setState({ loading: true });
    setOpen(new Set());
    api
      .get(`/invoices/customer/${customerId}/dues`)
      .then(({ data }) => {
        if (!live) return;
        const bills = data?.data || [];
        setState({ bills });
        // With a single bill, show what it's for straight away.
        if (bills.length === 1) setOpen(new Set([bills[0].id]));
      })
      .catch((error) => {
        if (live) setState({ error: apiError(error, "Unable to load the pending bills.") });
      });
    return () => {
      live = false;
    };
  }, [customerId, owes]);

  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const today = indiaToday();

  return (
    <div className="border-t border-slate-100 px-5 py-5">
      <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
        Pending bills
        {state.bills?.length > 0 && (
          <span className="ml-1.5 font-semibold normal-case tracking-normal text-slate-500">
            ({state.bills.length})
          </span>
        )}
      </h3>

      {!owes ? (
        <p className="rounded-xl border border-slate-100 p-3 text-sm text-slate-500">
          Nothing pending. All bills are paid.
        </p>
      ) : state.loading ? (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <LoaderCircle size={15} className="animate-spin" /> Loading bills...
        </p>
      ) : state.error ? (
        <p className="rounded-xl border border-red-100 bg-red-50 p-3 text-sm text-red-700">
          {state.error}
        </p>
      ) : !state.bills.length ? (
        <p className="rounded-xl border border-slate-100 p-3 text-sm text-slate-500">
          No unpaid bills found.
        </p>
      ) : (
        <ul className="space-y-2">
          {state.bills.map((bill) => {
            const showing = open.has(bill.id);
            const late = toDay(bill.due_date) && toDay(bill.due_date) < today;
            const partPaid = Number(bill.total_paid) > 0;
            return (
              <li key={bill.id} className="rounded-xl border border-slate-200">
                <button
                  type="button"
                  onClick={() => toggle(bill.id)}
                  aria-expanded={showing}
                  className="flex w-full items-start gap-3 rounded-xl p-3 text-left transition hover:bg-slate-50"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold tabular-nums text-slate-900">
                      {bill.invoice_number}
                      {bill.invoice_type === OPENING && (
                        <span className="ml-2 rounded-full bg-amber-50 px-1.5 py-px align-middle text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                          From Tally
                        </span>
                      )}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {bill.invoice_date && `Billed ${formatDay(toDay(bill.invoice_date))} · `}
                      <span className={late ? "font-medium text-rose-700" : ""}>
                        {dueText(bill, today)}
                      </span>
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-bold tabular-nums text-slate-900">
                      {formatMoney(bill.outstanding_balance)}
                    </p>
                    {partPaid && (
                      <p className="text-[11px] text-slate-500">
                        of {formatMoney(bill.total_amount)}
                      </p>
                    )}
                  </div>
                  <ChevronDown
                    size={16}
                    aria-hidden
                    className={`mt-0.5 shrink-0 text-slate-400 transition ${showing ? "rotate-180" : ""}`}
                  />
                </button>
                {showing && (
                  <div className="border-t border-slate-100 p-3">
                    <BillDetails bill={bill} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
