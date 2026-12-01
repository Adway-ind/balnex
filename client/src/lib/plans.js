import { BadgeCheck, Crown, Rocket, Store } from "lucide-react";

// One color and icon for each plan. Always show the plan name too, so that
// color is never the only way to tell plans apart.
const THEMES = {
  BASIC: {
    icon: Store,
    text: "text-plan-basic",
    soft: "bg-plan-basic-soft",
    border: "border-plan-basic",
    bar: "bg-plan-basic",
    button: "bg-plan-basic text-white hover:bg-plan-basic-dark",
    hex: "#176a7e",
  },
  PRO: {
    icon: Rocket,
    text: "text-plan-pro",
    soft: "bg-plan-pro-soft",
    border: "border-plan-pro",
    bar: "bg-plan-pro",
    button: "bg-plan-pro text-white hover:bg-plan-pro-dark",
    hex: "#6b3fc4",
  },
  PREMIUM: {
    icon: Crown,
    text: "text-plan-premium",
    soft: "bg-plan-premium-soft",
    border: "border-plan-premium",
    bar: "bg-plan-premium",
    button: "bg-plan-premium text-white hover:bg-plan-premium-dark",
    hex: "#8a5a00",
  },
};

const OTHER = {
  icon: BadgeCheck,
  text: "text-slate-700",
  soft: "bg-slate-100",
  border: "border-slate-400",
  bar: "bg-slate-500",
  button: "bg-slate-800 text-white hover:bg-slate-900",
  hex: "#1e293b",
};

export const getPlanTheme = (planKey) =>
  THEMES[String(planKey || "").toUpperCase()] || OTHER;

// How much a year costs less than 12 separate months, or 0 if it doesn't.
export const getYearlySaving = (plan) =>
  Math.max(0, Number(plan.monthly_price) * 12 - Number(plan.annual_price));
