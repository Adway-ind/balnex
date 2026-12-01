import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowDownToLine,
  CalendarDays,
  Clock3,
  FileText,
  HandCoins,
  LoaderCircle,
  RefreshCw,
  Wallet,
} from "lucide-react";
import api from "../services/api";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 2,
});

const formatMoney = (value) => money.format(Number(value) || 0);
const formatNumber = (value) =>
  new Intl.NumberFormat("en-IN").format(Number(value) || 0);

function getErrorMessage(error, fallback) {
  return error?.response?.data?.message || error?.message || fallback;
}

function downloadReport(analytics) {
  if (!analytics) return;

  const doc = new jsPDF("p", "mm", "a4");
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 15;
  const contentWidth = pageWidth - margin * 2;

  const formatPdfMoney = (value) =>
    `INR ${Number(value || 0).toLocaleString("en-IN", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  const generatedDate = analytics.generatedAt
    ? new Date(analytics.generatedAt).toLocaleString("en-IN")
    : new Date().toLocaleString("en-IN");

  // Premium Indigo Header Banner
  doc.setFillColor(79, 70, 229);
  doc.rect(0, 0, pageWidth, 40, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(22);
  doc.text("BALNEX", margin, 18);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text("EXECUTIVE BUSINESS ANALYTICS REPORT", margin, 26);

  doc.setFontSize(8);
  doc.setTextColor(224, 231, 255);
  doc.text(`Generated on: ${generatedDate}`, margin, 33);

  let y = 52;
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("Financial Performance Summary", margin, y);

  y += 7;
  const cardGap = 6;
  const cardWidth = (contentWidth - cardGap) / 2;
  const cardHeight = 24;

  const cards = [
    {
      label: "TOTAL BILLED",
      value: formatPdfMoney(analytics.billedTotal),
      color: [238, 242, 255],
    },
    {
      label: "TOTAL COLLECTED",
      value: formatPdfMoney(analytics.collectedTotal),
      color: [236, 253, 245],
    },
    {
      label: "OUTSTANDING",
      value: formatPdfMoney(analytics.outstandingTotal),
      color: [255, 251, 235],
    },
    {
      label: "OVERDUE",
      value: formatPdfMoney(analytics.overdueTotal),
      color: [254, 242, 242],
    },
  ];

  cards.forEach((card, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = margin + col * (cardWidth + cardGap);
    const cardY = y + row * (cardHeight + 5);

    doc.setFillColor(...card.color);
    doc.roundedRect(x, cardY, cardWidth, cardHeight, 2.5, 2.5, "F");

    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.5);
    doc.text(card.label, x + 6, cardY + 8);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(11.5);
    doc.text(card.value, x + 6, cardY + 17);
  });

  y += cardHeight * 2 + 16;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text("Invoice Fulfillment Pipeline", margin, y);
  y += 4;

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin },
    head: [
      ["Total Invoices Issued", "Fully Settled", "Partially Settled", "Unpaid"],
    ],
    body: [
      [
        analytics.totalInvoices || 0,
        analytics.paidCount || 0,
        analytics.partialCount || 0,
        analytics.unpaidCount || 0,
      ],
    ],
    theme: "grid",
    styles: {
      font: "helvetica",
      fontSize: 9,
      cellPadding: 4.5,
      halign: "center",
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [51, 65, 85],
      fontStyle: "bold",
    },
    bodyStyles: { textColor: [30, 41, 59] },
  });

  y = doc.lastAutoTable.finalY + 12;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text("Top Account Details", margin, y);
  y += 6;

  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentWidth, 20, 2.5, 2.5, "F");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text("PRIMARY CLIENT BY GROSS BILLED", margin + 6, y + 8);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(
    analytics.topCustomer?.name || "No billing record found",
    margin + 6,
    y + 15,
  );

  doc.setFontSize(10.5);
  doc.text(
    formatPdfMoney(analytics.topCustomer?.billed),
    pageWidth - margin - 6,
    y + 13,
    { align: "right" },
  );

  y += 28;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text("Six-Month Revenue & Collection History", margin, y);
  y += 4;

  const monthlyRows = (analytics.monthly || []).map((month) => [
    month.label || month.key,
    formatPdfMoney(month.billed),
    formatPdfMoney(month.collected),
  ]);

  autoTable(doc, {
    startY: y,
    margin: { left: margin, right: margin, bottom: 20 },
    head: [["Period", "Gross Billed", "Total Realized"]],
    body: monthlyRows.length ? monthlyRows : [["No historical data", "—", "—"]],
    theme: "striped",
    styles: {
      font: "helvetica",
      fontSize: 8.5,
      cellPadding: 4,
      textColor: [51, 65, 85],
      lineColor: [226, 232, 240],
      lineWidth: 0.15,
    },
    headStyles: {
      fillColor: [79, 70, 229],
      textColor: [255, 255, 255],
      fontStyle: "bold",
    },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.35 },
      1: { halign: "right" },
      2: { halign: "right" },
    },
  });

  const totalPages = doc.internal.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 14, pageWidth - margin, pageHeight - 14);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      "Balnex Platform • Financial Analytics Engine",
      margin,
      pageHeight - 8,
    );
    doc.text(
      `Page ${page} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 8,
      { align: "right" },
    );
  }

  doc.save(`Balnex-Analytics-${new Date().toISOString().slice(0, 10)}.pdf`);
}

function Panel({ children, className = "" }) {
  return (
    <section
      className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_3px_0_rgba(0,0,0,0.03)] backdrop-blur-sm ${className}`}
    >
      {children}
    </section>
  );
}

function MetricCard({ label, value, detail, icon: Icon, tone = "blue" }) {
  const toneStyles = {
    blue: {
      bg: "bg-blue-50/70 border-blue-100",
      iconBg: "bg-blue-100 text-blue-600",
      accent: "text-blue-600",
    },
    green: {
      bg: "bg-emerald-50/70 border-emerald-100",
      iconBg: "bg-emerald-100 text-emerald-600",
      accent: "text-emerald-600",
    },
    amber: {
      bg: "bg-amber-50/70 border-amber-100",
      iconBg: "bg-amber-100 text-amber-600",
      accent: "text-amber-600",
    },
    rose: {
      bg: "bg-rose-50/70 border-rose-100",
      iconBg: "bg-rose-100 text-rose-600",
      accent: "text-rose-600",
    },
    violet: {
      bg: "bg-violet-50/70 border-violet-100",
      iconBg: "bg-violet-100 text-violet-600",
      accent: "text-violet-600",
    },
  };

  const style = toneStyles[tone] || toneStyles.blue;

  return (
    <article className="group relative overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
            {label}
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
            {value}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-xl p-2.5 transition-transform duration-200 group-hover:scale-105 ${style.iconBg}`}
        >
          <Icon size={18} strokeWidth={2.2} />
        </span>
      </div>
      {detail && (
        <div className="mt-3 flex items-center gap-1.5 border-t border-slate-100 pt-2.5 text-xs text-slate-500">
          <span>{detail}</span>
        </div>
      )}
    </article>
  );
}

function LoadingCard() {
  return (
    <div className="animate-pulse rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex justify-between">
        <div className="h-3 w-20 rounded bg-slate-200" />
        <div className="h-8 w-8 rounded-lg bg-slate-100" />
      </div>
      <div className="mt-4 h-6 w-32 rounded bg-slate-200" />
      <div className="mt-3 h-3 w-24 rounded bg-slate-100" />
    </div>
  );
}

function TrendChart({ months = [] }) {
  const maxAmount = Math.max(
    1,
    ...months.flatMap((month) => [
      Number(month.billed) || 0,
      Number(month.collected) || 0,
    ]),
  );

  if (!months.length) {
    return (
      <div className="flex h-52 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 text-sm text-slate-400">
        <CalendarDays className="mb-2 text-slate-300" size={24} />
        No historical trends available for this timeframe.
      </div>
    );
  }

  return (
    <div className="mt-4">
      <div className="relative flex h-60 items-end justify-between gap-2 border-b border-slate-100 pb-2 sm:gap-6">
        <div className="pointer-events-none absolute inset-0 flex flex-col justify-between opacity-30">
          <div className="border-b border-dashed border-slate-300 w-full" />
          <div className="border-b border-dashed border-slate-300 w-full" />
          <div className="border-b border-dashed border-slate-300 w-full" />
        </div>

        {months.map((month) => {
          const billed = Number(month.billed) || 0;
          const collected = Number(month.collected) || 0;
          const billedHeight = maxAmount ? (billed / maxAmount) * 100 : 0;
          const collectedHeight = maxAmount ? (collected / maxAmount) * 100 : 0;

          return (
            <div
              key={month.key || month.label}
              className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              <div className="pointer-events-none absolute bottom-full mb-2 hidden w-36 flex-col rounded-lg bg-brand-950 [--color-slate-400:var(--color-brand-200)] [--color-slate-500:var(--color-brand-200)] p-2 text-xs text-white shadow-xl group-hover:flex z-20">
                <span className="font-semibold text-slate-300">
                  {month.label}
                </span>
                <span className="mt-1 flex items-center justify-between">
                  <span className="text-indigo-300">Billed:</span>
                  <span>{formatMoney(billed)}</span>
                </span>
                <span className="flex items-center justify-between">
                  <span className="text-emerald-300">Collected:</span>
                  <span>{formatMoney(collected)}</span>
                </span>
              </div>

              <div className="flex h-44 w-full items-end justify-center gap-1.5 z-10">
                <div
                  className="w-3 rounded-t-md bg-gradient-to-t from-indigo-600 to-indigo-500 transition-all duration-300 hover:brightness-110 sm:w-4"
                  style={{
                    height: `${Math.max(billed ? 4 : 0, billedHeight)}%`,
                  }}
                />
                <div
                  className="w-3 rounded-t-md bg-gradient-to-t from-emerald-500 to-emerald-400 transition-all duration-300 hover:brightness-110 sm:w-4"
                  style={{
                    height: `${Math.max(collected ? 4 : 0, collectedHeight)}%`,
                  }}
                />
              </div>

              <span className="mt-3 truncate text-xs font-semibold text-slate-500">
                {month.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export default function AnalyticsAssistant() {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(true);
  const [analyticsError, setAnalyticsError] = useState("");

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    setAnalyticsError("");

    try {
      const response = await api.get("/analytics-assistant/summary");
      if (!response.data?.success || !response.data.analytics) {
        throw new Error(
          response.data?.message || "Unable to load analytics summary.",
        );
      }
      setAnalytics(response.data.analytics);
    } catch (error) {
      setAnalyticsError(
        getErrorMessage(error, "Unable to load business overview."),
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <header className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Analytics
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            See how much you've billed, collected and are still owed.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadAnalytics}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200/90 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => downloadReport(analytics)}
            disabled={!analytics || loading}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 hover:shadow-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ArrowDownToLine size={14} />
            Export Executive PDF
          </button>
        </div>
      </header>

      {/* Error Callout */}
      {analyticsError && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-rose-200 bg-rose-50/80 p-4 text-xs font-medium text-rose-700"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle size={16} />
            <span>{analyticsError}</span>
          </div>
          <button
            type="button"
            onClick={loadAnalytics}
            className="font-bold underline hover:no-underline"
          >
            Retry
          </button>
        </div>
      )}

      {/* Primary KPI Overview Cards */}
      <section aria-label="Executive Overview">
        <div className="mb-3.5 flex items-center justify-between">
          <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Real-Time Summary
          </h2>
          <span className="text-xs font-medium text-slate-400">
            {analytics?.generatedAt
              ? `Synced ${new Date(analytics.generatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`
              : "Connecting records..."}
          </span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {loading ? (
            Array.from({ length: 4 }).map((_, idx) => <LoadingCard key={idx} />)
          ) : (
            <>
              <MetricCard
                label="Gross Billed"
                value={formatMoney(analytics?.billedTotal)}
                detail={`${formatNumber(analytics?.totalInvoices)} Total invoices issued`}
                icon={FileText}
                tone="blue"
              />
              <MetricCard
                label="Realized Collection"
                value={formatMoney(analytics?.collectedTotal)}
                detail={`This month: ${formatMoney(analytics?.currentMonth?.collected)}`}
                icon={Wallet}
                tone="green"
              />
              <MetricCard
                label="Total Outstanding"
                value={formatMoney(analytics?.outstandingTotal)}
                detail={`${formatNumber(analytics?.unpaidCount)} Unpaid · ${formatNumber(analytics?.partialCount)} Partial`}
                icon={HandCoins}
                tone="amber"
              />
              <MetricCard
                label="Total Overdue"
                value={formatMoney(analytics?.overdueTotal)}
                detail={`${formatNumber(analytics?.overdueCount)} Invoices past due`}
                icon={Clock3}
                tone="rose"
              />
            </>
          )}
        </div>
      </section>

      {/* Six-Month Comparative Performance Chart Panel */}
      <Panel className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-bold text-slate-900 text-sm">
              Six-Month Performance Trend
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Comparison between total billings created and collections realized
            </p>
          </div>

          <div className="flex items-center gap-5 text-xs font-semibold text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-indigo-600" />
              Invoiced
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
              Collected
            </span>
          </div>
        </div>

        {loading ? (
          <div className="flex h-56 items-center justify-center text-xs text-slate-400">
            <LoaderCircle
              size={18}
              className="mr-2 animate-spin text-indigo-600"
            />
            Loading trend metrics...
          </div>
        ) : (
          <TrendChart months={analytics?.monthly || []} />
        )}
      </Panel>

      {/* Footer Info */}
      <footer className="text-center text-xs text-slate-400">
        Aggregated from invoices and payment logs saved in Balnex. Displayed in
        INR (₹).
      </footer>
    </div>
  );
}
