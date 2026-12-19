import { useEffect, useRef } from "react";

const INDIA = "Asia/Kolkata";
const OPEN_COLLECT = "balnex:open-collect";
const PAYMENT_RECORDED = "balnex:payment-recorded";

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

// Formats a date as YYYY-MM-DD in India.
const indiaDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: INDIA,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const rupeesAndPaise = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

// "₹950" for whole rupees, "₹36,773.60" (not "₹36,773.6") with paise.
export const formatMoney = (value) => {
  const n = Number(value) || 0;
  return (Math.round(n * 100) % 100 === 0 ? rupees : rupeesAndPaise).format(n);
};

export const indiaToday = () => indiaDate.format(new Date());

/**
 * Return the calendar day as YYYY-MM-DD.
 *
 * The API can send midnight in India as the previous day in UTC, so cutting
 * the first 10 characters from a timestamp can give the wrong day.
 */
export function toDay(value) {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value);

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : indiaDate.format(date);
}

export function addDays(day, amount) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(from, to) {
  return Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86400000,
  );
}

export function formatDay(value) {
  const day = toDay(value);
  if (!day) return "—";

  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export const isCancelled = (invoice) =>
  String(invoice?.status || "").trim().toUpperCase() === "CANCELLED";

export const balanceOf = (invoice) =>
  isCancelled(invoice)
    ? 0
    : Math.max(0, Number(invoice?.outstanding_balance) || 0);

// An invoice is overdue from the day after its due date.
export function invoiceStatus(invoice, today = indiaToday()) {
  if (isCancelled(invoice)) return "Cancelled";
  if (balanceOf(invoice) <= 0) return "Paid";

  const due = toDay(invoice.due_date);
  if (due && due < today) return "Overdue";

  return Number(invoice.total_paid) > 0 ? "Partial" : "Unpaid";
}

export const METHOD_LABELS = {
  CASH: "Cash",
  UPI: "UPI",
  BANK_TRANSFER: "Bank transfer",
  CARD: "Card",
  ADVANCE: "Advance",
  OTHER: "Other",
};

export const methodLabel = (method) =>
  METHOD_LABELS[method] || "Not recorded";

export function apiError(error, fallback) {
  return error.response?.data?.message || fallback;
}

export function downloadCsv(filename, rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    // Stop spreadsheet apps from running customer-entered text as a formula.
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) {
      text = `'${text}`;
    }
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = rows.map((row) => row.map(cell).join(",")).join("\r\n");
  // The first character tells Excel that the file uses UTF-8.
  const url = URL.createObjectURL(
    new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Open the Collect payment form from any page, optionally for one customer.
export function openCollect(customerId = null) {
  window.dispatchEvent(
    new CustomEvent(OPEN_COLLECT, { detail: { customerId } }),
  );
}

export function notifyPaymentRecorded() {
  window.dispatchEvent(new Event(PAYMENT_RECORDED));
}

function useWindowEvent(name, handler) {
  const latest = useRef(handler);

  useEffect(() => {
    latest.current = handler;
  });

  useEffect(() => {
    const listener = (event) => latest.current(event);
    window.addEventListener(name, listener);
    return () => window.removeEventListener(name, listener);
  }, [name]);
}

export const useOpenCollect = (handler) =>
  useWindowEvent(OPEN_COLLECT, (event) => handler(event.detail));

export const usePaymentRecorded = (handler) =>
  useWindowEvent(PAYMENT_RECORDED, handler);
