import { useCallback, useEffect, useState } from "react";

import api from "../services/api";

/** Return true if the plan or trial is running. */
export function isPlanRunning(subscription) {
  const status = String(subscription?.status || "").toUpperCase();
  const end =
    status === "TRIALING"
      ? subscription.trial_ends_at
      : status === "ACTIVE"
        ? subscription.current_period_ends_at
        : null;

  return Boolean(
    end &&
      new Date(
        typeof end === "string" ? end.trim().replace(" ", "T") : end,
      ).getTime() > Date.now(),
  );
}

/**
 * Load the shop's plan and usage. `info` is null until they load, or if they
 * can't. Pages still work without it, because the API checks every limit.
 */
export function usePlanUsage() {
  const [info, setInfo] = useState(null);

  const reload = useCallback(async () => {
    try {
      const [usage, current, plans] = await Promise.all([
        api.get("/subscriptions/usage"),
        api.get("/subscriptions/current"),
        // Only used to suggest a higher plan.
        api.get("/subscriptions/plans").catch(() => null),
      ]);
      const subscription = current.data.subscription || null;

      setInfo({
        usage: usage.data.data,
        subscription,
        plans: plans?.data.plans || null,
        active: isPlanRunning(subscription),
      });
    } catch (error) {
      console.error("Plan usage load error:", error.message);
      setInfo(null);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  return { info, reload };
}
