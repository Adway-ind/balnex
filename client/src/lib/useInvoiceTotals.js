import { useEffect, useState } from "react";
import api from "../services/api";
import { toPreview } from "./invoice";
import { apiError } from "./shop";

const WAIT_MS = 350;
const NONE = { request: "", totals: null, error: "" };

/**
 * Get the invoice's totals from the API, shortly after each change. Only the
 * API calculates GST.
 *
 * `totals` is null until it matches the form, so old totals are never shown.
 * `lastTotals` can be old. Only use it to decide which fields to show.
 */
export function useInvoiceTotals(form, context, isReady) {
  // The context isn't sent, but the result depends on it. For example, the
  // customer's state may have just been added.
  const request = isReady
    ? JSON.stringify({
        body: toPreview(form, context),
        context,
        supplyTypes: form.lines.map((line) => line.supplyType),
      })
    : "";
  const [result, setResult] = useState(NONE);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!request) return undefined;

    // Ignore replies to older requests.
    let active = true;
    const finish = (change) => {
      if (active) setResult({ ...NONE, ...change, request });
    };
    const timer = setTimeout(async () => {
      try {
        const { data } = await api.post(
          "/invoices/preview",
          JSON.parse(request).body,
          { timeout: 30000 },
        );
        if (!data?.data) throw new Error("Invalid reply");
        finish({ totals: data.data });
      } catch (err) {
        finish({ error: apiError(err, "Unable to work out the total.") });
      }
    }, WAIT_MS);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [request, attempt]);

  const isCurrent = result.request === request;

  return {
    totals: isCurrent ? result.totals : null,
    lastTotals: result.totals,
    error: isCurrent ? result.error : "",
    reload: () => {
      setResult(NONE);
      setAttempt((current) => current + 1);
    },
  };
}
