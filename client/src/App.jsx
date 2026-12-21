
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useEffect, useState } from "react";
import api from "./services/api";
import { hasAccess } from "./lib/planUsage";

import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import NotFound from "./pages/NotFound";

import DashboardLayout from "./layouts/DashboardLayout";
import Dashboard from "./pages/Dashboard";
import Collections from "./pages/Collections";
import Dues from "./pages/Dues";
import Customers from "./pages/Customers";
import Invoices from "./pages/Invoices";
import Payments from "./pages/Payments";
import Quotations from "./pages/Quotations";
import Gstr1 from "./pages/Gstr1";
import Reminders from "./pages/Reminders";
import Companies from "./pages/Companies";
import DeletionHistory from "./pages/DeletionHistory";
import Notifications from "./pages/Notification";
import Login from "./pages/Login";
import Register from "./pages/Register";
import Subscription from "./pages/Subscription";
import Settings from "./pages/settings";
import Support from "./pages/Support";
import AnalyticsAssistant from "./pages/AnalyticsAssistant";
import VerifySecurity from "./pages/VerifySecurity";
import Stock from "./pages/stock";
import StockIn from "./pages/StockIn";
import StockOut from "./pages/StockOut";
import StockAdjustments from "./pages/StockAdjustments";
import StockHistory from "./pages/StockHistory";
import PrivacyPolicy from "./pages/PrivacyPolicy";

// Website
import LandingPage from "./pages/web/LandingPage";

function RequireAuth({ children }) {
  const location = useLocation();
  const token = localStorage.getItem("balnex_token");

  if (!token) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  return children;
}

function RequireFeature({ children, feature }) {
  const [loading, setLoading] = useState(true);
  const [allowed, setAllowed] = useState(false);

  useEffect(() => {
    let active = true;

    async function checkFeature() {
      try {
        const response = await api.get("/subscriptions/current");
        const subscription = response.data?.subscription;

        const status = String(subscription?.status || "").toUpperCase();

        const validSubscription =
          (status === "TRIALING" &&
            subscription?.trial_ends_at &&
            new Date(subscription.trial_ends_at).getTime() > Date.now()) ||
          (status === "ACTIVE" &&
            subscription?.current_period_ends_at &&
            new Date(subscription.current_period_ends_at).getTime() >
              Date.now());

        if (active) {
          setAllowed(
            Boolean(validSubscription) && hasAccess(subscription, feature)
          );
        }
      } catch (error) {
        console.error("Feature access check failed:", error);
        if (active) setAllowed(false);
      } finally {
        if (active) setLoading(false);
      }
    }

    checkFeature();

    return () => {
      active = false;
    };
  }, [feature]);

  if (loading) {
    return (
      <div className="p-8 text-center">
        Checking plan permissions...
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="mx-auto mt-16 max-w-lg rounded-2xl border bg-white p-8 text-center shadow-sm">
        <h2 className="text-xl font-bold text-slate-900">
          Upgrade required
        </h2>

        <p className="mt-2 text-sm text-slate-700">
          This feature is not included in your current subscription plan.
        </p>

        <button
          onClick={() => window.location.assign("/subscription")}
          className="mt-5 rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white"
        >
          View subscription plans
        </button>
      </div>
    );
  }

  return children;
}

export default function App() {
  return (
    <Routes>
      {/* Public landing page */}
      <Route path="/" element={<LandingPage />} />

      {/* Authentication */}
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/verify-security" element={<VerifySecurity />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      {/* Protected dashboard */}
      <Route
        element={
          <RequireAuth>
            <DashboardLayout />
          </RequireAuth>
        }
      >
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/collections" element={<Collections />} />
        <Route path="/dues" element={<Dues />} />

        <Route
          path="/analytics"
          element={
            <RequireFeature feature="ANALYTICS">
              <AnalyticsAssistant />
            </RequireFeature>
          }
        />

        <Route path="/customers" element={<Customers />} />

        <Route
          path="/companies"
          element={
            <RequireFeature feature="COMPANIES">
              <Companies />
            </RequireFeature>
          }
        />

        <Route path="/invoices" element={<Invoices />} />
        <Route path="/quotations" element={<Quotations />} />
        <Route path="/reports/gstr1" element={<Gstr1 />} />
        <Route path="/stock/in" element={<StockIn />} />
        <Route path="/stock/out" element={<StockOut />} />
        <Route path="/stock/adjustments" element={<StockAdjustments />} />
        <Route path="/stock/history" element={<StockHistory />} />
        <Route path="/stock/*" element={<Stock />} />
        <Route path="/payments" element={<Payments />} />
        <Route path="/reminders" element={<Reminders />} />
        <Route path="/history" element={<DeletionHistory />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/subscription" element={<Subscription />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/support" element={<Support />} />
        <Route path="/privacy-policy" element={<PrivacyPolicy />} />
      </Route>

      {/* 404 - All unknown routes */}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
