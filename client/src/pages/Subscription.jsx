import { useCallback, useEffect, useState } from "react";
import { Check, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";
import { Link } from "react-router-dom";
import api from "../services/api";
import PlanBadge from "../components/PlanBadge";
import { UsagePanel } from "../components/PlanUsage";
import {
  Button,
  buttonClass,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
} from "../components/ui";
import { getPlanTheme, getYearlySaving } from "../lib/plans";
import {
  getItems,
  getNextPlan,
  getPlanLimits,
  isQuietLimit,
} from "../lib/planUsage";
import { formatDay, formatMoney } from "../lib/shop";

const STATUS = {
  ACTIVE: ["Active", "bg-emerald-50 text-emerald-800"],
  TRIALING: ["Free trial", "bg-sky-50 text-sky-800"],
  PAST_DUE: ["Payment overdue", "bg-amber-50 text-amber-900"],
  CANCELLED: ["Cancelled", "bg-slate-100 text-slate-700"],
  EXPIRED: ["Ended", "bg-slate-100 text-slate-700"],
};

// The server lets shops with these statuses start any plan.
const CAN_START_ANY_PLAN = ["TRIALING", "EXPIRED", "CANCELLED", "PAST_DUE"];

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

// A plan can end before the server's hourly job marks it as ended.
function getStatus(subscription) {
  const status = String(subscription?.status || "").toUpperCase();
  const end =
    status === "TRIALING"
      ? subscription.trial_ends_at
      : status === "ACTIVE"
        ? subscription.current_period_ends_at
        : null;

  return end && new Date(end).getTime() <= Date.now() ? "EXPIRED" : status;
}

function getAction(plan, subscription, status) {
  if (!subscription) {
    return { label: `Choose ${plan.name}`, disabled: true };
  }

  const isCurrent = Number(subscription.plan_id) === Number(plan.id);

  if (CAN_START_ANY_PLAN.includes(status)) {
    return {
      label:
        isCurrent && status !== "TRIALING" && !subscription.trial_ends_at
          ? `Renew ${plan.name}`
          : `Choose ${plan.name}`,
      disabled: false,
    };
  }

  if (isCurrent) return { label: "Your current plan", disabled: true };

  if (Number(plan.display_order) > Number(subscription.display_order)) {
    return {
      label: `Upgrade to ${plan.name}`,
      disabled: false,
      losesTime: true,
    };
  }

  return {
    label: "Available when your plan ends",
    disabled: true,
  };
}

function TrialBanner({ endDate }) {
  const days = Math.ceil((new Date(endDate).getTime() - Date.now()) / 86400000);

  return (
    <section className="flex flex-col gap-5 rounded-xl bg-brand-950 p-5 text-white sm:p-6 lg:flex-row lg:items-center lg:justify-between">
      <div>
        <h2 className="text-xl font-bold">
          {days === 1
            ? "Less than a day left in your free trial"
            : `${days} days left in your free trial`}
        </h2>
        <p className="mt-1 text-sm text-brand-100">
          It ends on {formatDay(endDate)}. Your records stay saved, and you can
          choose a plan at any time. A plan starts once you&apos;ve paid, and
          any unused trial time ends then.
        </p>
      </div>
      <a href="#plans" className={buttonClass("accent", "shrink-0")}>
        Choose a plan
      </a>
    </section>
  );
}

function CurrentPlan({ subscription, status }) {
  const theme = getPlanTheme(subscription.plan_key);
  const [label, style] = STATUS[status] || [status, STATUS.EXPIRED[1]];
  const isTrial = String(subscription.status).toUpperCase() === "TRIALING";
  const endDate = isTrial
    ? subscription.trial_ends_at
    : subscription.current_period_ends_at;
  const isRunning = status === "ACTIVE" || status === "TRIALING";

  const details = [
    [
      "Billing",
      isTrial
        ? "Free trial"
        : subscription.billing_cycle === "ANNUAL"
          ? "Yearly"
          : "Monthly",
    ],
    [isRunning ? "Ends" : "End date", formatDay(endDate)],
  ];

  if (status === "TRIALING") return <TrialBanner endDate={endDate} />;

  return (
    <Panel className="overflow-hidden">
      <div className={`h-1.5 ${theme.bar}`} />
      <div className="flex flex-col gap-6 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-sm font-medium text-slate-600">
            {isRunning ? "Your plan" : "Your last plan"}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <PlanBadge
              planKey={subscription.plan_key}
              name={subscription.plan_name}
              large
            />
            <span
              className={`rounded-md px-2 py-1 text-xs font-semibold ${style}`}
            >
              {label}
            </span>
          </div>
        </div>
        <dl className="grid gap-5 sm:grid-cols-2 sm:gap-10">
          {details.map(([term, value]) => (
            <div key={term}>
              <dt className="text-sm text-slate-600">{term}</dt>
              <dd className="mt-0.5 font-semibold text-slate-950">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {!isRunning && (
        <p className="border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-950 sm:px-6">
          Choose a plan to create invoices and send reminders again. You can
          still see your records and record payments.
        </p>
      )}
      {isRunning && Boolean(subscription.cancel_at_period_end) && (
        <p className="border-t border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-950 sm:px-6">
          Your plan is set to end on {formatDay(endDate)}.
        </p>
      )}
    </Panel>
  );
}

function PlanCard({ plan, annual, isCurrent, action, busyPlan, onChoose }) {
  const theme = getPlanTheme(plan.plan_key);
  const listPrice = Number(annual ? plan.annual_price : plan.monthly_price);
  // An offer from Balnex. Checkout charges this price while it's on.
  const offerPrice = annual ? plan.offer?.annual_price : plan.offer?.monthly_price;
  const price = offerPrice ?? listPrice;
  const saving = annual ? getYearlySaving(plan) : 0;
  const busy = busyPlan === Number(plan.id);
  const features = Array.isArray(plan.features) ? plan.features : [];

  return (
    <article
      className={`flex flex-col overflow-hidden rounded-xl border bg-white ${
        isCurrent ? `border-2 ${theme.border}` : "border-slate-200"
      }`}
    >
      <div className={`p-5 sm:p-6 ${theme.soft}`}>
        <div className="flex min-h-8 items-center justify-between gap-2">
          <h3>
            <PlanBadge planKey={plan.plan_key} name={plan.name} large />
          </h3>
          {isCurrent && (
            <span className={`text-sm font-semibold ${theme.text}`}>
              Your plan
            </span>
          )}
        </div>
        {plan.description && (
          <p className="mt-2 text-sm text-slate-700">{plan.description}</p>
        )}
        {offerPrice != null && (
          <p className="mt-4 inline-flex flex-wrap items-center gap-1.5 rounded-lg bg-marigold-300 px-2 py-1 text-xs font-bold text-brand-950">
            {plan.offer.name} ·{" "}
            {plan.offer.discount_type === "PERCENT"
              ? `${plan.offer.discount_value}% off`
              : `${formatMoney(plan.offer.discount_value)} off`}
            {plan.offer.ends_on && (
              <span className="font-semibold opacity-75">
                until {formatDay(plan.offer.ends_on)}
              </span>
            )}
          </p>
        )}
        {offerPrice != null && (
          <p className="mt-2 text-sm text-slate-600 line-through">
            <span className="sr-only">Usual price </span>
            {formatMoney(listPrice)}
          </p>
        )}
        <p
          className={`${offerPrice != null ? "mt-0.5" : "mt-5"} text-3xl font-bold tracking-tight text-slate-950`}
        >
          {formatMoney(price)}
          <span className="text-base font-normal text-slate-700">
            {annual ? " / year" : " / month"}
          </span>
        </p>
        <p className="mt-1 min-h-5 text-sm text-slate-700">
          {saving > 0 &&
            `Save ${formatMoney(saving)} compared with paying monthly`}
        </p>
      </div>

      <div className="flex flex-1 flex-col p-5 sm:p-6">
        <dl className="mb-5 text-sm">
          {getPlanLimits(plan).map(({ key, label, value }) => (
            <div
              key={key}
              className="flex items-baseline justify-between gap-3 border-b border-slate-100 py-2"
            >
              <dt className="text-slate-600">{label}</dt>
              <dd className="font-bold tabular-nums text-slate-950">{value}</dd>
            </div>
          ))}
        </dl>
        <ul className="flex-1 space-y-3 text-sm text-slate-700">
          {features.map((feature) => (
            <li key={feature} className="flex gap-2.5">
              <Check
                size={18}
                aria-hidden="true"
                className={`mt-0.5 shrink-0 ${theme.text}`}
              />
              {feature}
            </li>
          ))}
        </ul>

        {action.losesTime && (
          <p className="mt-6 text-sm text-slate-700">
            Starts today at {offerPrice != null ? "the offer price" : "the full price"}. Unused time on your current plan
            isn&apos;t carried over. What you&apos;ve used this month still
            counts.
          </p>
        )}
        <button
          type="button"
          onClick={() => onChoose(plan, action)}
          disabled={action.disabled || busyPlan !== null || !(price > 0)}
          className={`mt-6 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${
            action.disabled
              ? "bg-slate-100 text-slate-700"
              : `${theme.button} disabled:opacity-60`
          }`}
        >
          {busy && <LoaderCircle size={17} className="animate-spin" />}
          {busy ? "Opening payment..." : action.label}
        </button>
      </div>
    </article>
  );
}

export default function Subscription() {
  const [plans, setPlans] = useState(null);
  const [subscription, setSubscription] = useState(null);
  // null means it couldn't load. undefined means it's still loading.
  const [usage, setUsage] = useState(undefined);
  const [billingCycle, setBillingCycle] = useState("MONTHLY");
  const [loading, setLoading] = useState(true);
  const [busyPlan, setBusyPlan] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [review, setReview] = useState("");

  const load = useCallback(async () => {
    setLoading(true);

    try {
      const [plansResponse, currentResponse, usageResponse] =
        await Promise.all([
          api.get("/subscriptions/plans"),
          api.get("/subscriptions/current"),
          // Shops can still choose a plan if this fails.
          api.get("/subscriptions/usage").catch(() => null),
        ]);

      setPlans(plansResponse.data.plans || []);
      setSubscription(currentResponse.data.subscription || null);
      setUsage(usageResponse?.data.data || null);
      setError("");
    } catch (err) {
      setError(
        err.response?.data?.message || "Unable to load your subscription.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const status = getStatus(subscription);
  const annual = billingCycle === "ANNUAL";
  const isRunning = status === "ACTIVE" || status === "TRIALING";
  // A plan with more of a limit that's almost used or reached.
  const nextPlan =
    status === "ACTIVE" &&
    getItems(usage)
      .filter(({ key, level }) => level !== "OK" && !isQuietLimit(key))
      .map((item) => getNextPlan(item, subscription, plans))
      .find(Boolean);

  async function verifyPayment(plan, response) {
    try {
      const result = await api.post("/subscriptions/verify-payment", {
        razorpay_order_id: response.razorpay_order_id,
        razorpay_payment_id: response.razorpay_payment_id,
        razorpay_signature: response.razorpay_signature,
      });

      if (result.data?.code === "PAYMENT_NEEDS_REVIEW") {
        await load();
        setReview(result.data.message);
        return;
      }

      if (!result.data?.success) {
        throw new Error(result.data?.message || "Payment not confirmed.");
      }

      await load();
      setSuccess(
        result.data.payment?.addedTime
          ? `More time has been added to your ${plan.name} plan.`
          : `Your ${plan.name} plan is active.`,
      );
    } catch (err) {
      console.error("Subscription payment check failed:", err);
      // The customer may have been charged, so do not suggest paying again.
      setError(
        "We couldn't confirm your payment. Don't pay again yet. Wait a minute, then select Refresh. If your plan hasn't changed, contact Balnex Support.",
      );
    } finally {
      setBusyPlan(null);
    }
  }

  async function choosePlan(plan, action) {
    if (
      action.losesTime &&
      !window.confirm(
        `Upgrade to ${plan.name} today?\n\nYou'll pay the full price, and your new plan will start straight away. Unused time on your ${subscription.plan_name} plan, which ends on ${formatDay(subscription.current_period_ends_at)}, won't be carried over.`,
      )
    ) {
      return;
    }

    setError("");
    setSuccess("");
    setReview("");
    setBusyPlan(Number(plan.id));

    try {
      if (!(await loadRazorpayScript())) {
        throw new Error(
          "The payment page couldn't load. Check your internet connection.",
        );
      }

      const { data } = await api.post("/subscriptions/checkout", {
        planId: Number(plan.id),
        billingCycle,
      });

      if (!data?.success || !data.payment?.orderId) {
        throw new Error(data?.message || "Unable to start the payment.");
      }

      const checkout = new window.Razorpay({
        key: data.payment.keyId,
        amount: data.payment.amount,
        currency: data.payment.currency,
        order_id: data.payment.orderId,
        name: "Balnex",
        description: `${plan.name} plan, ${annual ? "1 year" : "1 month"}`,
        theme: { color: getPlanTheme(plan.plan_key).hex },
        modal: { ondismiss: () => setBusyPlan(null) },
        handler: (response) => verifyPayment(plan, response),
      });

      // Razorpay stays open so the customer can try again. Closing it clears
      // the busy state.
      checkout.on("payment.failed", (response) => {
        setError(
          response.error?.description || "The payment failed. Try again.",
        );
      });

      checkout.open();
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to start the payment.",
      );
      setBusyPlan(null);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Subscription"
        description="See your plan, what you've used and how plans compare."
      >
        <Button variant="secondary" onClick={load} disabled={loading}>
          <RefreshCw size={17} className={loading ? "animate-spin" : ""} />
          Refresh
        </Button>
      </PageHeader>

      {error && <ErrorMessage>{error}</ErrorMessage>}
      {success && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          {success}
        </p>
      )}

      {review && (
        <p
          role="status"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-950"
        >
          {review} If you need help,{" "}
          <Link to="/support?new=1" className="underline">contact Balnex Support</Link>.
        </p>
      )}

      {subscription && (
        <CurrentPlan subscription={subscription} status={status} />
      )}
      {isRunning && usage && (
        <UsagePanel
          usage={usage}
          action={
            nextPlan && (
              <a
                href="#plans"
                className={`inline-flex min-h-11 items-center rounded-lg px-4 py-2 text-sm font-semibold ${getPlanTheme(nextPlan.plan_key).button}`}
              >
                Get higher limits
              </a>
            )
          }
        />
      )}

      {isRunning && usage === null && (
        <p className="rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-700">
          We couldn&apos;t load what you&apos;ve used. Select Refresh to try
          again.
        </p>
      )}

      {plans && !subscription && (
        <ErrorMessage>
          Your shop doesn&apos;t have a subscription record.{" "}
          <Link to="/support?new=1" className="underline">Contact Balnex Support</Link>{" "}
          before choosing a plan.
        </ErrorMessage>
      )}

      <section id="plans" className="scroll-mt-20 space-y-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-xl font-bold tracking-tight text-slate-950">
              Compare plans
            </h2>
            <p className="mt-0.5 text-sm text-slate-600">
              Every plan includes GST invoices, stock and payments, with 1
              login.
            </p>
          </div>
          <div
            role="group"
            aria-label="Billing period"
            className="inline-flex self-start rounded-lg bg-slate-200/70 p-1"
          >
            {[
              ["Monthly", "MONTHLY"],
              ["Yearly", "ANNUAL"],
            ].map(([label, value]) => (
              <button
                key={value}
                type="button"
                aria-pressed={billingCycle === value}
                disabled={busyPlan !== null}
                onClick={() => setBillingCycle(value)}
                className={`min-h-11 rounded-md px-5 text-sm font-semibold ${
                  billingCycle === value
                    ? "bg-white text-slate-950 shadow-sm"
                    : "text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {!plans && !error && <EmptyState title="Loading plans..." />}
        {plans?.length === 0 && (
          <EmptyState title="No plans are available right now" />
        )}

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {(plans || []).map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              annual={annual}
              isCurrent={
                subscription !== null &&
                // A trial isn't one of these plans.
                status !== "TRIALING" &&
                Number(subscription.plan_id) === Number(plan.id)
              }
              action={getAction(plan, subscription, status)}
              busyPlan={busyPlan}
              onChoose={choosePlan}
            />
          ))}
        </div>
      </section>

      <p className="flex items-start gap-2 text-sm text-slate-600">
        <ShieldCheck size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
        Payments are handled by Razorpay. Your plan starts after the payment is
        confirmed.
        {status === "TRIALING" &&
          " Any unused trial time ends when a paid plan starts."}
      </p>
    </div>
  );
}
