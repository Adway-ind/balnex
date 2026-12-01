import { getPlanTheme } from "../lib/plans";

// Shows the plan name with its color and icon.
export default function PlanBadge({ planKey, name, large = false }) {
  const theme = getPlanTheme(planKey);
  const Icon = theme.icon;

  return (
    <span
      className={`inline-flex items-center gap-1.5 font-bold ${theme.text} ${
        large
          ? "text-xl tracking-tight"
          : `rounded-md px-2 py-0.5 text-xs ${theme.soft}`
      }`}
    >
      <Icon size={large ? 22 : 14} aria-hidden="true" />
      {name}
    </span>
  );
}
