import { useState } from "react";

import { formatDay, formatMoney } from "../lib/shop";

/** A short title for one Tally entry, the same as on the PDF. */
function describe(line) {
  const number = line.bill_number ? ` ${line.bill_number}` : "";
  switch (line.kind) {
    case "BILL":
      return line.bill_number ? `Bill${number}` : "Bill (no number)";
    case "PAID_OUT":
      return `Paid to customer${line.bill_number ? ` (${line.voucher_type || "Payment"}${number})` : ""}`;
    case "OLD_BILL":
      return `Earlier bill${number}`;
    case "EARLIER":
      return `Balance from before ${line.bill_date ? formatDay(line.bill_date) : "the Day Book"}`;
    case "RECEIPT":
      return `${/^receipt$/i.test(line.voucher_type || "") ? "Cash receipt" : line.voucher_type || "Payment received"}${number}`;
    default:
      return `${line.voucher_type || "Other entry"}${number}`;
  }
}

/** A bill a receipt paid, as stored on the receipt, in the same words. */
const asLine = (paid) => ({
  kind: paid.kind,
  voucher_type: paid.type,
  bill_number: paid.number,
  bill_date: paid.date,
});

const due = (line) => Number(line.amount_due || 0);
const total = (line) => Number(line.bill_total || 0);
const sameBill = (paid, line) =>
  paid.kind === line.kind &&
  (paid.number || "") === (line.bill_number || "") &&
  (paid.date || "") === (line.bill_date || "");

const PILL = {
  Due: "bg-rose-50 text-rose-700 ring-rose-200",
  "Part paid": "bg-amber-50 text-amber-800 ring-amber-200",
  Paid: "bg-emerald-50 text-emerald-700 ring-emerald-200",
};

function Status({ line }) {
  if (["EARLIER", "RECEIPT"].includes(line.kind) || line.bill_total === null) return null;
  const label = due(line) <= 0 ? "Paid" : total(line) - due(line) > 0.004 ? "Part paid" : "Due";
  return (
    <span
      className={`ml-2 inline-flex rounded-full px-1.5 py-px align-middle text-[10px] font-semibold ring-1 ${PILL[label]}`}
    >
      {label}
    </span>
  );
}

function Title({ line }) {
  return (
    <p className="font-semibold text-slate-900">
      {describe(line)}
      {line.kind !== "EARLIER" && line.bill_date && (
        <span className="font-normal text-slate-500"> · {formatDay(line.bill_date)}</span>
      )}
      <Status line={line} />
    </p>
  );
}

/** The products on a Tally bill. */
function Items({ items }) {
  if (!items?.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-slate-600">
      {items.map((item, index) => (
        <li key={index} className="flex justify-between gap-3">
          <span className="min-w-0">
            {item.name}
            {item.qty && (
              <span className="text-slate-500">
                {" "}
                × {item.qty}
                {item.rate ? ` @ ${item.rate}` : ""}
              </span>
            )}
          </span>
          <span className="shrink-0 text-slate-500">{formatMoney(item.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Small rows under a heading, such as "Paid with" or "Paid for". */
function Links({ title, rows, empty }) {
  return (
    <div className="mt-2 rounded-lg bg-white/70 px-2.5 py-2 ring-1 ring-amber-100">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">{title}</p>
      {rows.length ? (
        <ul className="mt-1 space-y-0.5">
          {rows.map((row, index) => (
            <li key={index} className="flex justify-between gap-3 text-slate-700">
              <span className="min-w-0">{row.label}</span>
              <span className="shrink-0 tabular-nums">{formatMoney(row.amount)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-slate-500">{empty}</p>
      )}
    </div>
  );
}

const dated = (line) =>
  `${describe(line)}${line.kind !== "EARLIER" && line.bill_date ? ` · ${formatDay(line.bill_date)}` : ""}`;

/** One row that opens to show more. */
function Row({ line, amount, amountClass = "text-slate-500", children }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="text-xs">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="flex w-full items-start gap-3 px-4 py-2.5 text-left hover:bg-amber-50"
      >
        <div className="min-w-0 flex-1">
          <Title line={line} />
        </div>
        <p className={`shrink-0 ${amountClass}`}>{amount}</p>
        <span
          aria-hidden
          className={`shrink-0 text-slate-400 transition ${open ? "rotate-90" : ""}`}
        >
          ›
        </span>
      </button>
      {open && <div className="px-4 pb-3">{children}</div>}
    </li>
  );
}

/** A list you can open, for paid bills and receipts. */
function More({ title, children }) {
  return (
    <details className="group border-t border-amber-200/80">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-amber-50">
        {title}
        <span className="text-slate-400 transition group-open:rotate-90" aria-hidden>
          ›
        </span>
      </summary>
      <ul className="divide-y divide-amber-100 border-t border-amber-100">{children}</ul>
    </details>
  );
}

/**
 * What makes up an opening balance brought from Tally: the bills still owed
 * with their items, then the bills already paid and the receipts that paid
 * them. Paid bills and receipts open to show which paid which. For
 * reference only; the amount owed is the invoice's total.
 */
export default function TallyBalanceLines({ lines }) {
  if (!lines?.length) return null;

  const owed = lines.filter((line) => due(line) > 0);
  const paid = lines.filter((line) => line.kind !== "RECEIPT" && due(line) <= 0);
  const receipts = lines.filter((line) => line.kind === "RECEIPT");
  const received = receipts.reduce((sum, line) => sum + total(line), 0);

  // The receipts that paid a bill, from what each receipt paid.
  const paidWith = (line) =>
    receipts.flatMap((receipt) =>
      (receipt.items || [])
        .filter((bill) => sameBill(bill, line))
        .map((bill) => ({ label: dated(receipt), amount: bill.amount })),
    );

  return (
    <section className="rounded-2xl border border-amber-200/80 bg-amber-50/40">
      <header className="border-b border-amber-200/80 px-4 py-3">
        <h4 className="text-sm font-semibold text-slate-900">
          What makes up this balance
        </h4>
        <p className="mt-0.5 text-xs text-slate-500">
          From Tally, latest first. Tally doesn&apos;t link receipts to bills, so
          payments are taken to clear the oldest bills first.
        </p>
      </header>
      <ul className="divide-y divide-amber-100">
        {owed.map((line, index) => {
          const partPaid = line.bill_total !== null && total(line) - due(line) > 0.004;
          return (
            <li key={index} className="flex items-start gap-3 px-4 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <Title line={line} />
                <Items items={line.items} />
                {partPaid && (
                  <Links
                    title="Paid with"
                    rows={paidWith(line)}
                    empty="Paid before the Day Book starts."
                  />
                )}
              </div>
              <div className="shrink-0 text-right">
                <p className="font-semibold text-slate-900">{formatMoney(due(line))}</p>
                {partPaid && (
                  <p className="text-slate-500">
                    {formatMoney(total(line) - due(line))} paid of {formatMoney(total(line))}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {paid.length > 0 && (
        <More title={`Paid bills (${paid.length})`}>
          {paid.map((line, index) => (
            <Row key={index} line={line} amount={formatMoney(total(line))}>
              <Items items={line.items} />
              <Links
                title="Paid with"
                rows={paidWith(line)}
                empty="Paid before the Day Book starts."
              />
            </Row>
          ))}
        </More>
      )}

      {receipts.length > 0 && (
        <More title={`Payments received (${receipts.length}) · ${formatMoney(received)}`}>
          {receipts.map((line, index) => (
            <Row
              key={index}
              line={line}
              amount={formatMoney(total(line))}
              amountClass="font-semibold text-emerald-700"
            >
              <Links
                title="Paid for"
                rows={(line.items || []).map((bill) => ({
                  label: dated(asLine(bill)),
                  amount: bill.amount,
                }))}
                empty="Not matched to a bill."
              />
            </Row>
          ))}
        </More>
      )}
    </section>
  );
}
