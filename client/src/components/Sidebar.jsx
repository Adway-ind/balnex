import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";
import {
  Bell,
  Building2,
  ChevronsLeft,
  ChevronsRight,
  CreditCard,
  FileSignature,
  FileSpreadsheet,
  FileText,
  HandCoins,
  History,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  MessageCircle,
  Package,
  Settings,
  Sparkles,
  Users,
  Wallet,
  WalletCards,
  X,
} from "lucide-react";
import api from "../services/api";
import { hasAccess } from "../lib/planUsage";
import { useShop } from "../lib/shopBrand";
import { ShopMark } from "./ui";
import PlanBadge from "./PlanBadge";
import BusinessSwitcher from "./BusinessSwitcher";

const groups = [
  {
    label: "Money",
    links: [
      { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { to: "/collections", label: "Daily collections", icon: WalletCards },
      { to: "/dues", label: "Customer dues", icon: HandCoins },
      { to: "/payments", label: "Payments", icon: Wallet },
      { to: "/reminders", label: "Reminders", icon: MessageCircle },
    ],
  },
  {
    label: "Shop",
    links: [
      { to: "/invoices", label: "Invoices", icon: FileText },
      { to: "/quotations", label: "Quotations", icon: FileSignature },
      { to: "/reports/gstr1", label: "GSTR-1 report", icon: FileSpreadsheet },
      { to: "/customers", label: "Customers", icon: Users },
      {
        to: "/companies",
        label: "Companies",
        icon: Building2,
        feature: "COMPANIES",
      },
      { to: "/stock", label: "Stock", icon: Package },
      {
        to: "/analytics",
        label: "Analytics",
        icon: Sparkles,
        feature: "ANALYTICS",
      },
    ],
  },
  {
    label: "Account",
    links: [
      { to: "/notifications", label: "Notifications", icon: Bell },
      { to: "/history", label: "Deleted customers", icon: History },
      { to: "/subscription", label: "Subscription", icon: CreditCard },
      { to: "/settings", label: "Settings", icon: Settings },
      { to: "/support", label: "Help and support", icon: LifeBuoy },
    ],
  },
];

function getUser() {
  try {
    return JSON.parse(localStorage.getItem("balnex_user") || "null");
  } catch {
    return null;
  }
}

// Match the server: a plan only counts until its end date.
function getPlan(subscription) {
  const status = String(subscription?.status || "").toUpperCase();
  const end =
    status === "TRIALING"
      ? subscription?.trial_ends_at
      : status === "ACTIVE"
        ? subscription?.current_period_ends_at
        : null;
  const endTime = end
    ? new Date(
        typeof end === "string" ? end.trim().replace(" ", "T") : end,
      ).getTime()
    : 0;
  const active = endTime > Date.now();
  // A trial isn't one of the plans, whichever plan it's saved with.
  const trial = active && status === "TRIALING";

  return {
    active,
    key: trial ? "" : String(subscription?.plan_key || "").toUpperCase(),
    name: trial ? "Free trial" : subscription?.plan_name || "No plan",
    status: active ? "Active" : "Ended",
  };
}

export default function Sidebar({ open, onClose }) {
  const [collapsed, setCollapsed] = useState(false);
  const [subscription, setSubscription] = useState(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let active = true;

    api
      .get("/subscriptions/current")
      .then((response) => {
        if (!active) return;
        setSubscription(response.data?.subscription || null);
        setLoaded(true);
      })
      .catch((error) => {
        console.error("Sidebar subscription load error:", error);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return undefined;

    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose]);

  const user = getUser();
  const shop = useShop();
  const plan = getPlan(subscription);
  const canSee = (link) =>
    !link.feature || (plan.active && hasAccess(subscription, link.feature));

  const logOut = () => {
    localStorage.removeItem("balnex_token");
    localStorage.removeItem("balnex_user");
    window.location.replace("/");
  };

  // Only large screens can collapse the menu.
  const textClass = collapsed ? "lg:sr-only" : "";
  const itemClass = `relative flex min-h-10 items-center gap-3 rounded-lg px-3 text-[13.5px] font-medium transition-colors ${
    collapsed ? "lg:justify-center lg:px-0" : ""
  }`;
  const CollapseIcon = collapsed ? ChevronsRight : ChevronsLeft;

  return (
    <>
      {open && (
        <button
          type="button"
          aria-label="Close menu"
          onClick={onClose}
          className="fixed inset-0 z-40 bg-brand-950/60 lg:hidden"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex h-dvh w-64 shrink-0 flex-col bg-brand-950 text-brand-100 transition-[transform,visibility] duration-200 lg:visible lg:sticky lg:top-0 lg:translate-x-0 ${
          collapsed ? "lg:w-20" : ""
        } ${open ? "visible translate-x-0" : "invisible -translate-x-full"}`}
      >
        <div
          className={`flex h-16 shrink-0 items-center justify-between gap-2 px-5 ${
            collapsed ? "lg:justify-center lg:px-0" : ""
          }`}
        >
          <Link
            to="/dashboard"
            onClick={onClose}
            aria-label={`${shop?.name || "Balnex"} dashboard`}
            title={collapsed ? shop?.name : undefined}
            className={`min-w-0 flex-1 ${
              collapsed ? "lg:w-8 lg:flex-none lg:overflow-hidden" : ""
            }`}
          >
            <ShopMark shop={shop} inverse />
          </Link>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close menu"
            className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white/10 lg:hidden"
          >
            <X size={20} />
          </button>
        </div>

        <nav
          aria-label="Main"
          className="min-h-0 flex-1 space-y-6 overflow-y-auto px-3 py-4 [scrollbar-color:var(--color-brand-800)_transparent] [scrollbar-width:thin]"
        >
          {groups.map((group) => (
            <div key={group.label}>
              <p
                className={`px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-brand-300/80 ${textClass}`}
              >
                {group.label}
              </p>
              {group.links.filter(canSee).map(({ to, label, icon: Icon }) => (
                <NavLink
                  key={to}
                  to={to}
                  onClick={onClose}
                  title={collapsed ? label : undefined}
                  className={({ isActive }) =>
                    `${itemClass} ${
                      isActive
                        ? "bg-brand-700/60 text-white before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-brand-300"
                        : "text-brand-100/85 hover:bg-white/6 hover:text-white"
                    }`
                  }
                >
                  <Icon size={18} className="shrink-0" aria-hidden="true" />
                  <span className={textClass}>{label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-white/10 p-3">
          <div className={`px-3 pb-2 ${collapsed ? "lg:hidden" : ""}`}>
            <p className="truncate text-sm font-semibold text-white">
              {user?.name || user?.email || "Your account"}
            </p>
            {loaded && (
              <Link
                to="/subscription"
                onClick={onClose}
                className="mt-1 flex min-h-8 items-center gap-2 text-xs text-brand-200 hover:text-white"
              >
                <PlanBadge planKey={plan.key} name={plan.name} />
                {plan.status}
              </Link>
            )}
          </div>
          <BusinessSwitcher
            collapsed={collapsed}
            itemClass={itemClass}
            textClass={textClass}
          />
          <button
            type="button"
            onClick={logOut}
            title={collapsed ? "Log out" : undefined}
            className={`${itemClass} w-full hover:bg-white/8 hover:text-white`}
          >
            <LogOut size={19} className="shrink-0" aria-hidden="true" />
            <span className={textClass}>Log out</span>
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand menu" : "Collapse menu"}
            className={`${itemClass} hidden w-full hover:bg-white/8 hover:text-white lg:flex`}
          >
            <CollapseIcon size={19} className="shrink-0" aria-hidden="true" />
            <span className={textClass}>Collapse menu</span>
          </button>
        </div>
      </aside>
    </>
  );
}
