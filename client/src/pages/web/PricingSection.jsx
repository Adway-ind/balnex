import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import api from "../../services/api";
import PlanBadge from "../../components/PlanBadge";
import { ErrorMessage, buttonClass } from "../../components/ui";
import { getPlanTheme, getYearlySaving } from "../../lib/plans";
import { getPlanLimits } from "../../lib/planUsage";

const formatPrice = (amount, currency) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: currency || "INR",
    maximumFractionDigits: 0,
  }).format(amount);

const featureName = (feature) =>
  typeof feature === "string" ? feature : feature?.name || feature?.label;

export default function PricingSection() {
  const [plans, setPlans] = useState(null);
  const [annual, setAnnual] = useState(false);
  const [error, setError] = useState(false);
  const signedIn = Boolean(localStorage.getItem("balnex_token"));

  const load = useCallback(async () => {
    try {
      const response = await api.get("/subscriptions/public-plans");

      if (!Array.isArray(response.data?.plans)) {
        throw new Error("Invalid pricing response.");
      }

      setPlans(response.data.plans);
      setError(false);
    } catch (err) {
      console.error("Pricing plans error:", err);
      setError(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <section id="pricing" className="bg-white px-5 py-20 lg:py-24">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-brand-950">
              Plans and prices
            </h2>
            <p className="mt-2 text-slate-600">
              Start with a 7-day free trial.
            </p>
          </div>
          <div
            role="group"
            aria-label="Billing period"
            className="inline-flex self-start rounded-lg bg-slate-100 p-1"
          >
            {[
              ["Monthly", false],
              ["Yearly", true],
            ].map(([label, value]) => (
              <button
                key={label}
                type="button"
                aria-pressed={annual === value}
                onClick={() => setAnnual(value)}
                className={`min-h-11 rounded-md px-5 text-sm font-semibold ${
                  annual === value
                    ? "bg-white text-brand-900 shadow-sm"
                    : "text-slate-700"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-10">
          {error && (
            <ErrorMessage onRetry={load}>
              We couldn&apos;t load the plans.
            </ErrorMessage>
          )}
          {!plans && !error && (
            <p className="py-12 text-slate-600">Loading plans...</p>
          )}
          {plans?.length === 0 && (
            <p className="py-12 text-slate-600">
              No plans are available right now.
            </p>
          )}

          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {(plans || []).map((plan) => {
              const price = Number(
                annual ? plan.annual_price : plan.monthly_price,
              );
              const theme = getPlanTheme(plan.plan_key);
              const saving = annual ? getYearlySaving(plan) : 0;

              return (
                <article
                  key={plan.id}
                  className="relative flex flex-col overflow-hidden rounded-xl border border-slate-200 p-6 pt-8"
                >
                  <div
                    className={`absolute inset-x-0 top-0 h-1.5 ${theme.bar}`}
                  />
                  <h3>
                    <PlanBadge
                      planKey={plan.plan_key}
                      name={plan.name}
                      large
                    />
                  </h3>
                  {plan.description && (
                    <p className="mt-1 text-sm text-slate-600">
                      {plan.description}
                    </p>
                  )}
                  <p className="mt-5 text-3xl font-bold tracking-tight text-brand-950">
                    {price > 0
                      ? formatPrice(price, plan.currency)
                      : "Price not available"}
                    {price > 0 && (
                      <span className="text-base font-normal text-slate-600">
                        {annual ? " / year" : " / month"}
                      </span>
                    )}
                  </p>
                  {saving > 0 && (
                    <p className="mt-1 text-sm text-slate-600">
                      Save {formatPrice(saving, plan.currency)} compared with
                      paying monthly
                    </p>
                  )}
                  <ul className="mt-6 flex-1 space-y-3 text-sm text-slate-700">
                    {[
                      ...getPlanLimits(plan).map(
                        ({ label, value }) => `${label}: ${value}`,
                      ),
                      ...(Array.isArray(plan.features)
                        ? plan.features.map(featureName)
                        : []),
                    ]
                      .filter(Boolean)
                      .map((feature) => (
                        <li key={feature} className="flex gap-2.5">
                          <Check
                            size={18}
                            className={`mt-0.5 shrink-0 ${theme.text}`}
                            aria-hidden="true"
                          />
                          {feature}
                        </li>
                      ))}
                  </ul>
                  <Link
                    to={signedIn ? "/subscription" : "/register"}
                    className={buttonClass("secondary", "mt-8 w-full")}
                  >
                    {signedIn ? "View subscription" : "Start free trial"}
                  </Link>
                </article>
              );
            })}
          </div>

          <p className="mt-6 text-sm text-slate-600">
            Subscription payments are handled by Razorpay.
          </p>
        </div>
      </div>
    </section>
  );
}
