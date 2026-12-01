import { useState } from "react";
import { formatMoney } from "../lib/shop";

const series = [
  { key: "billed", label: "Billed", color: "bg-chart-billed" },
  { key: "received", label: "Received", color: "bg-chart-received" },
];

const compact = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  maximumFractionDigits: 1,
});

// Round the top of the scale up to a simple number.
function getScaleTop(value) {
  if (value <= 0) return 1000;

  const size = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 10].find((step) => step * size >= value) * size;
}

// Both values use the same scale. They can be seen on hover, focus or tap, and
// in the table below.
export default function MonthlyChart({ months }) {
  const [active, setActive] = useState(null);
  const top = getScaleTop(
    Math.max(...months.flatMap((month) => [month.billed, month.received])),
  );

  return (
    <div className="p-5">
      <ul className="flex flex-wrap gap-5 text-sm text-slate-700">
        {series.map((item) => (
          <li key={item.key} className="flex items-center gap-2">
            <span className={`h-3 w-3 rounded-sm ${item.color}`} />
            {item.label}
          </li>
        ))}
      </ul>

      <div className="mt-6 flex gap-3">
        <div
          aria-hidden="true"
          className="flex h-48 w-14 shrink-0 flex-col justify-between text-right text-xs leading-none text-slate-600"
        >
          <span>{compact.format(top)}</span>
          <span>{compact.format(top / 2)}</span>
          <span>₹0</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="relative grid h-48 grid-cols-6 border-b border-slate-300">
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-slate-200" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-slate-200" />

            {months.map((month, index) => (
              <button
                key={month.key}
                type="button"
                aria-label={`${month.name}: billed ${formatMoney(month.billed)}, received ${formatMoney(month.received)}`}
                onMouseEnter={() => setActive(index)}
                onMouseLeave={() => setActive(null)}
                onFocus={() => setActive(index)}
                onBlur={() => setActive(null)}
                onClick={() => setActive(index)}
                className={`relative flex h-full items-end justify-center gap-0.5 ${
                  active === index ? "bg-brand-50" : ""
                }`}
              >
                {series.map((item) => (
                  <span
                    key={item.key}
                    className={`w-full max-w-4 rounded-t ${item.color}`}
                    style={{ height: `${(month[item.key] / top) * 100}%` }}
                  />
                ))}

                {active === index && (
                  <span
                    className={`pointer-events-none absolute top-2 z-10 w-44 rounded-lg bg-brand-950 p-3 text-left text-sm text-white shadow-lg ${
                      index < 2
                        ? "left-0"
                        : index > 3
                          ? "right-0"
                          : "left-1/2 -translate-x-1/2"
                    }`}
                  >
                    <span className="block font-semibold">{month.name}</span>
                    {series.map((item) => (
                      <span
                        key={item.key}
                        className="mt-1 flex justify-between gap-3"
                      >
                        <span>{item.label}</span>
                        <span className="tabular-nums">
                          {formatMoney(month[item.key])}
                        </span>
                      </span>
                    ))}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div
            aria-hidden="true"
            className="mt-2 grid grid-cols-6 text-center text-xs text-slate-600"
          >
            {months.map((month) => (
              <span key={month.key}>{month.label}</span>
            ))}
          </div>
        </div>
      </div>

      <details className="mt-4 text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-brand-700">
          Show as a table
        </summary>
        <table className="w-full text-right">
          <thead>
            <tr className="border-b border-slate-200 text-slate-600">
              <th className="py-2 text-left font-medium">Month</th>
              {series.map((item) => (
                <th key={item.key} className="py-2 font-medium">
                  {item.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.key} className="border-b border-slate-100">
                <th className="py-2 text-left font-medium">{month.name}</th>
                {series.map((item) => (
                  <td key={item.key} className="py-2">
                    {formatMoney(month[item.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
