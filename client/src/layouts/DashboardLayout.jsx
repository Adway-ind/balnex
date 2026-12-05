import { useCallback, useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  CheckCircle2,
  FileText,
  HandCoins,
  LayoutDashboard,
  Menu,
  Plus,
} from "lucide-react";
import ChatBot from "../components/ChatBot";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";
import Payments from "../pages/Payments";
import { openCollect, useOpenCollect } from "../lib/shop";
import { useShop } from "../lib/shopBrand";

const tabClass =
  "flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-medium";

function Tab({ to, label, icon: Icon }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        `${tabClass} ${isActive ? "text-brand-700" : "text-slate-600"}`
      }
    >
      <Icon size={20} aria-hidden="true" />
      {label}
    </NavLink>
  );
}

export default function DashboardLayout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collect, setCollect] = useState(null);
  const [message, setMessage] = useState("");

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const shop = useShop();

  // Name the browser tab after the shop while its dashboard is open.
  useEffect(() => {
    if (!shop?.name) return undefined;

    const previous = document.title;
    document.title = `${shop.name} · Balnex`;
    return () => {
      document.title = previous;
    };
  }, [shop?.name]);

  useOpenCollect(({ customerId }) => {
    setMessage("");
    // Keep a form that is already open, because it may be saving a payment.
    setCollect((current) => current || { customerId });
  });

  useEffect(() => {
    if (!message) return undefined;

    const timer = setTimeout(() => setMessage(""), 5000);
    return () => clearTimeout(timer);
  }, [message]);

  return (
    <div className="min-h-screen lg:flex">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-lg focus:bg-white focus:px-4 focus:py-3"
      >
        Skip to content
      </a>

      <Sidebar open={sidebarOpen} onClose={closeSidebar} />

      <div className="min-w-0 flex-1">
        <Topbar onMenuClick={() => setSidebarOpen(true)} />
        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1440px] px-4 pb-40 pt-6 outline-none sm:px-6 lg:px-8 lg:pb-28 lg:pt-8"
        >
          <Outlet />
        </main>
      </div>

      <nav
        aria-label="Quick menu"
        className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <Tab to="/dashboard" label="Home" icon={LayoutDashboard} />
        <Tab to="/dues" label="Dues" icon={HandCoins} />
        <button
          type="button"
          onClick={() => openCollect()}
          className={`${tabClass} font-semibold text-brand-950`}
        >
          <span className="grid h-8 w-12 place-items-center rounded-full bg-marigold-400">
            <Plus size={20} aria-hidden="true" />
          </span>
          Collect
        </button>
        <Tab to="/invoices" label="Invoices" icon={FileText} />
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className={`${tabClass} text-slate-600`}
        >
          <Menu size={20} aria-hidden="true" />
          More
        </button>
      </nav>

      <ChatBot />

      {collect && (
        <Payments
          embedded
          initialCustomerId={collect.customerId}
          onClose={() => setCollect(null)}
          onPaymentRecorded={() => {
            setCollect(null);
            setMessage("Payment recorded.");
          }}
        />
      )}

      <div role="status" aria-live="polite">
        {message && (
          <p className="fixed bottom-24 left-1/2 z-[90] flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-lg bg-brand-950 px-4 py-3 text-sm font-medium text-white shadow-lg lg:bottom-8">
            <CheckCircle2 size={18} className="text-marigold-400" />
            {message}
          </p>
        )}
      </div>
    </div>
  );
}
