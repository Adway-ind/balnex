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

// The plan shown as "Most popular", in the dark card.
const FEATURED = "PRO";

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
    <section
      id="pricing"
      className="scroll-mt-24 border-t border-slate-200 bg-white px-4 py-20 sm:px-6 md:py-28"
    >
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-[0.08em] text-brand-600">
              Pricing
            </p>
            <h2 className="text-3xl font-bold tracking-tight text-brand-950 md:text-4xl">
              Simple plans. Clear prices.
            </h2>
            <p className="mt-2 text-slate-600">
              Start with a 7-day free trial. No card needed.
            </p>
          </div>
          <div
            role="group"
            aria-label="Billing period"
            className="inline-flex self-start rounded-lg border border-slate-200 bg-slate-50 p-1 sm:self-auto"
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
                    ? "bg-white text-brand-950 shadow-sm"
                    : "text-slate-600 hover:text-brand-950"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-12">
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

          <div className="grid items-stretch gap-6 md:grid-cols-2 lg:grid-cols-3">
            {(plans || []).map((plan) => {
              const price = Number(
                annual ? plan.annual_price : plan.monthly_price,
              );
              const theme = getPlanTheme(plan.plan_key);
              const saving = annual ? getYearlySaving(plan) : 0;
              const featured =
                String(plan.plan_key || "").toUpperCase() === FEATURED;
              const Icon = theme.icon;

              return (
                <article
                  key={plan.id}
                  className={`flex h-full flex-col rounded-xl p-6 ${
                    featured
                      ? "border border-brand-800 bg-brand-950 text-white shadow-xl"
                      : "border border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3>
                      {featured ? (
                        <span className="inline-flex items-center gap-1.5 text-xl font-bold tracking-tight">
                          <Icon
                            size={22}
                            className="text-marigold-400"
                            aria-hidden="true"
                          />
                          {plan.name}
                        </span>
                      ) : (
                        <PlanBadge
                          planKey={plan.plan_key}
                          name={plan.name}
                          large
                        />
                      )}
                    </h3>
                    {featured && (
                      <span className="rounded-full bg-marigold-400 px-2.5 py-0.5 text-xs font-semibold text-brand-950">
                        Most popular
                      </span>
                    )}
                  </div>
                  {plan.description && (
                    <p
                      className={`mt-1 text-sm ${
                        featured ? "text-brand-200" : "text-slate-600"
                      }`}
                    >
                      {plan.description}
                    </p>
                  )}
                  <div
                    className={`mt-5 border-b pb-5 ${
                      featured ? "border-brand-800" : "border-slate-200"
                    }`}
                  >
                    <p className="text-3xl font-bold tracking-tight tabular-nums">
                      {price > 0
                        ? formatPrice(price, plan.currency)
                        : "Price not available"}
                      {price > 0 && (
                        <span
                          className={`text-base font-normal ${
                            featured ? "text-brand-200" : "text-slate-600"
                          }`}
                        >
                          {annual ? " / year" : " / month"}
                        </span>
                      )}
                    </p>
                    {saving > 0 && (
                      <p
                        className={`mt-1 text-sm ${
                          featured ? "text-marigold-300" : "text-emerald-700"
                        }`}
                      >
                        Save {formatPrice(saving, plan.currency)} compared
                        with paying monthly
                      </p>
                    )}
                  </div>
                  <ul
                    className={`mb-8 mt-6 flex-1 space-y-2.5 text-sm ${
                      featured ? "text-white" : "text-slate-700"
                    }`}
                  >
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
                            className={`mt-0.5 shrink-0 ${
                              featured ? "text-marigold-400" : theme.text
                            }`}
                            aria-hidden="true"
                          />
                          {feature}
                        </li>
                      ))}
                  </ul>
                  <Link
                    to={signedIn ? "/subscription" : "/register"}
                    className={buttonClass(
                      featured ? "accent" : "secondary",
                      "mt-auto w-full",
                    )}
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
