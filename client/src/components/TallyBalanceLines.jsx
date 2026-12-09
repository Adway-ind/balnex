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
    default:
      return `${line.voucher_type || "Other entry"}${number}`;
  }
}

/**
 * What makes up an opening balance brought from Tally: the latest bills with
 * their items, then older amounts. For reference only; the amount owed is the
 * invoice's total.
 */
export default function TallyBalanceLines({ lines }) {
  if (!lines?.length) return null;

  return (
    <section className="rounded-2xl border border-amber-200/80 bg-amber-50/40">
      <header className="border-b border-amber-200/80 px-4 py-3">
        <h4 className="text-sm font-semibold text-slate-900">
          What makes up this balance
        </h4>
        <p className="mt-0.5 text-xs text-slate-500">
          From Tally, latest first. Payments are taken to clear the oldest bills
          first.
        </p>
      </header>
      <ul className="divide-y divide-amber-100">
        {lines.map((line, index) => {
          const partial =
            line.bill_total !== null &&
            Number(line.bill_total) - Number(line.amount_due) > 0.004;
          return (
            <li key={index} className="flex items-start gap-3 px-4 py-3 text-xs">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-slate-900">
                  {describe(line)}
                  {line.kind !== "EARLIER" && line.bill_date && (
                    <span className="font-normal text-slate-500">
                      {" "}· {formatDay(line.bill_date)}
                    </span>
                  )}
                </p>
                {line.items?.length > 0 && (
                  <ul className="mt-1 space-y-0.5 text-slate-600">
                    {line.items.map((item, itemIndex) => (
                      <li key={itemIndex} className="flex justify-between gap-3">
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
                        <span className="shrink-0 text-slate-500">
                          {formatMoney(item.amount)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="shrink-0 text-right">
                <p className="font-semibold text-slate-900">
                  {formatMoney(line.amount_due)}
                </p>
                {partial && (
                  <p className="text-slate-500">
                    of {formatMoney(line.bill_total)}
                  </p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
