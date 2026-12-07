import { useEffect, useId, useRef, useState } from "react";
import { formatMoney } from "../lib/shop";

const compactMoney = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  notation: "compact",
  maximumFractionDigits: 1,
});

const SERIES = [
  { key: "billed", label: "Billed", color: "var(--color-chart-billed)" },
  { key: "received", label: "Received", color: "var(--color-chart-received)" },
];

const reduceMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Round the top of the scale up to a simple number.
function scaleTop(value) {
  if (value <= 0) return 1000;
  const size = 10 ** Math.floor(Math.log10(value));
  return [1, 1.5, 2, 2.5, 4, 5, 10].find((step) => step * size >= value) * size;
}

// A smooth line through the points that never overshoots below zero.
function smoothPath(points) {
  if (!points.length) return "";
  if (points.length === 1) return `M${points[0][0]},${points[0][1]}`;

  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const mid = (x0 + x1) / 2;
    d += ` C${mid},${y0} ${mid},${y1} ${x1},${y1}`;
  }
  return d;
}

function useWidth() {
  const ref = useRef(null);
  // Start small so the page never scrolls sideways before the first measure.
  const [width, setWidth] = useState(280);

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(240, entry.contentRect.width)),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return [ref, width];
}

/** A tiny trend line for a KPI card. */
export function Sparkline({ values, color, className = "h-10 w-28" }) {
  const id = useId();
  const width = 112;
  const height = 40;
  const max = Math.max(...values, 1);
  const points = values.map((value, index) => [
    values.length === 1 ? width : (index / (values.length - 1)) * width,
    height - 3 - (value / max) * (height - 8),
  ]);
  const line = smoothPath(points);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** A ring that fills to a percentage. */
export function ProgressRing({ value, size = 148, stroke = 14, color, track, children }) {
  const radius = (size - stroke) / 2;
  const length = 2 * Math.PI * radius;
  const [drawn, setDrawn] = useState(reduceMotion() ? value : 0);

  useEffect(() => {
    const frame = requestAnimationFrame(() => setDrawn(value));
    return () => cancelAnimationFrame(frame);
  }, [value]);

  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={track}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={length}
          strokeDashoffset={length * (1 - Math.min(1, Math.max(0, drawn) / 100))}
          style={{ transition: "stroke-dashoffset 900ms cubic-bezier(.2,.8,.2,1)" }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/**
 * Billed and received over time. Hover, tap or use the arrow keys to read each
 * point. Click a legend item to hide or show that line.
 */
export function TrendChart({ buckets, hidden, onToggle, mode = "area", onMode }) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState(null);
  const gradientId = useId();

  const height = 260;
  const pad = { top: 16, right: 12, bottom: 30, left: 52 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const visible = SERIES.filter((item) => !hidden.includes(item.key));
  const top = scaleTop(
    Math.max(0, ...buckets.flatMap((b) => visible.map((s) => b[s.key]))),
  );

  const bars = mode === "bars";
  const slot = innerW / Math.max(1, buckets.length);
  const x = (index) =>
    bars
      ? pad.left + slot * (index + 0.5)
      : pad.left + (buckets.length === 1 ? innerW / 2 : (index / (buckets.length - 1)) * innerW);
  const y = (value) => pad.top + innerH - (value / top) * innerH;

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => top * t);
  const labelEvery = Math.max(1, Math.ceil(buckets.length / Math.max(3, Math.floor(innerW / 64))));

  const pick = (clientX) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !buckets.length) return;
    const ratio = (clientX - box.left - pad.left) / innerW;
    const index = bars
      ? Math.floor(ratio * buckets.length)
      : Math.round(ratio * (buckets.length - 1));
    setActive(Math.min(buckets.length - 1, Math.max(0, index)));
  };

  const onKey = (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const delta = event.key === "ArrowRight" ? 1 : -1;
      setActive((current) =>
        Math.min(buckets.length - 1, Math.max(0, (current ?? buckets.length - 1) + delta)),
      );
    }
    if (event.key === "Escape") setActive(null);
  };

  const point = active == null ? null : buckets[active];
  const tipLeft = active == null ? 0 : x(active);
  const tipSide = tipLeft > width / 2 ? "right" : "left";

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {onMode && (
          <div className="order-last ml-auto inline-flex rounded-lg bg-slate-100 p-0.5" role="group" aria-label="Chart style">
            {["area", "bars"].map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => onMode(option)}
                className={`min-h-8 rounded-md px-2.5 text-xs font-semibold capitalize transition ${
                  mode === option ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {option === "area" ? "Line" : "Bars"}
              </button>
            ))}
          </div>
        )}
        {SERIES.map((item) => {
          const off = hidden.includes(item.key);
          return (
            <button
              key={item.key}
              type="button"
              aria-pressed={!off}
              onClick={() => onToggle(item.key)}
              className={`inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-xs font-semibold transition ${
                off
                  ? "border-slate-200 bg-white text-slate-400 line-through"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
              }`}
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ background: off ? "#cbd5e1" : item.color }}
              />
              {item.label}
            </button>
          );
        })}
      </div>

      <div
        ref={ref}
        role="img"
        tabIndex={0}
        aria-label="Billed and received over time. Use the left and right arrow keys to read each point."
        className="relative select-none rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
        onPointerMove={(event) => pick(event.clientX)}
        onPointerDown={(event) => pick(event.clientX)}
        onPointerLeave={(event) => event.pointerType === "mouse" && setActive(null)}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
      >
        <svg width={width} height={height} className="block overflow-visible">
          <defs>
            {SERIES.map((item) => (
              <linearGradient key={item.key} id={`${gradientId}-${item.key}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={item.color} stopOpacity="0.22" />
                <stop offset="100%" stopColor={item.color} stopOpacity="0" />
              </linearGradient>
            ))}
          </defs>

          {ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y(tick)}
                y2={y(tick)}
                stroke="#e2e8f0"
                strokeDasharray={tick === 0 ? "" : "3 5"}
              />
              <text
                x={pad.left - 10}
                y={y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                className="fill-slate-400 text-[11px] tabular-nums"
              >
                {tick === 0 ? "₹0" : compactMoney.format(tick)}
              </text>
            </g>
          ))}

          {buckets.map((bucket, index) =>
            (index % labelEvery === 0 && buckets.length - 1 - index >= labelEvery / 2) ||
            index === buckets.length - 1 ? (
              <text
                key={bucket.key}
                x={x(index)}
                y={height - 8}
                textAnchor={index === 0 ? "start" : index === buckets.length - 1 ? "end" : "middle"}
                className={`text-[11px] ${active === index ? "fill-slate-900 font-semibold" : "fill-slate-400"}`}
              >
                {bucket.label}
              </text>
            ) : null,
          )}

          {bars &&
            buckets.map((bucket, index) => {
              const group = Math.min(28, slot * 0.7);
              const each = group / Math.max(1, visible.length);
              return (
                <g key={bucket.key} opacity={active == null || active === index ? 1 : 0.45}>
                  {visible.map((item, n) => {
                    const h = Math.max(0, y(0) - y(bucket[item.key]));
                    return (
                      <rect
                        key={item.key}
                        x={x(index) - group / 2 + n * each + 0.5}
                        y={y(0) - h}
                        width={Math.max(1, each - 1)}
                        height={h}
                        rx={Math.min(3, each / 3)}
                        fill={item.color}
                      />
                    );
                  })}
                </g>
              );
            })}

          {!bars && visible.map((item) => {
            const points = buckets.map((bucket, index) => [x(index), y(bucket[item.key])]);
            const line = smoothPath(points);
            const base = y(0);
            return (
              <g key={item.key}>
                <path
                  d={`${line} L${points.at(-1)[0]},${base} L${points[0][0]},${base} Z`}
                  fill={`url(#${gradientId}-${item.key})`}
                />
                <path
                  d={line}
                  fill="none"
                  stroke={item.color}
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {point && (
            <g>
              <line
                x1={tipLeft}
                x2={tipLeft}
                y1={pad.top}
                y2={pad.top + innerH}
                stroke="#94a3b8"
                strokeDasharray="4 4"
              />
              {!bars && visible.map((item) => (
                <circle
                  key={item.key}
                  cx={tipLeft}
                  cy={y(point[item.key])}
                  r="5"
                  fill="white"
                  stroke={item.color}
                  strokeWidth="2.5"
                />
              ))}
            </g>
          )}
        </svg>

        {point && (
          <div
            className="pointer-events-none absolute top-2 z-10 w-48 rounded-xl bg-brand-950/95 p-3 text-sm text-white shadow-xl backdrop-blur"
            style={
              tipSide === "left"
                ? { left: Math.min(tipLeft + 12, width - 200) }
                : { right: Math.min(width - tipLeft + 12, width - 200) }
            }
          >
            <p className="font-semibold">{point.name}</p>
            {SERIES.map((item) => (
              <p key={item.key} className="mt-1.5 flex items-center justify-between gap-3">
                <span className="flex items-center gap-2 text-white/75">
                  <span className="h-2 w-2 rounded-full" style={{ background: item.color }} />
                  {item.label}
                </span>
                <span className="font-semibold tabular-nums">{formatMoney(point[item.key])}</span>
              </p>
            ))}
          </div>
        )}
      </div>

      <details className="mt-3 text-sm">
        <summary className="inline-flex min-h-10 cursor-pointer items-center font-medium text-brand-700">
          Show as a table
        </summary>
        <div className="max-h-64 overflow-auto">
          <table className="w-full text-right">
            <thead>
              <tr className="border-b border-slate-200 text-slate-600">
                <th className="py-2 text-left font-medium">Period</th>
                {SERIES.map((item) => (
                  <th key={item.key} className="py-2 font-medium">
                    {item.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {buckets.map((bucket) => (
                <tr key={bucket.key} className="border-b border-slate-100">
                  <th className="py-2 text-left font-medium">{bucket.name}</th>
                  {SERIES.map((item) => (
                    <td key={item.key} className="py-2 tabular-nums">
                      {formatMoney(bucket[item.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
