import { useCallback, useEffect, useState } from "react";
import GoogleAccount from "../components/GoogleAccount";

import {
  Building2,
  UserRound,
  FileText,
  Receipt,
  Bell,
  ShieldCheck,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Camera,
  LockKeyhole,
  Mail,
  Phone,
  MapPin,
  Hash,
  CalendarDays,
  Eye,
  EyeOff,
  RefreshCw,
  Percent,
  ArrowUpRight,
  MessageCircle,
} from "lucide-react";

import api from "../services/api";
import { refreshShop } from "../lib/shopBrand";
import WhatsAppSetup from "../components/WhatsAppSetup";

const sections = [
  {
    id: "business",

    label: "Business",

    subtitle: "Company identity",

    icon: Building2,
  },

  {
    id: "account",

    label: "Account",

    subtitle: "Personal details",

    icon: UserRound,
  },

  {
    id: "invoice",

    label: "Invoices",

    subtitle: "Numbering & terms",

    icon: FileText,
  },

  { id: "tax", label: "Tax", subtitle: "GST configuration", icon: Receipt },
  {
    id: "payments",
    label: "Payments",
    subtitle: "Bank & UPI details",
    icon: Receipt,
  },

  {
    id: "whatsapp",

    label: "WhatsApp Integration",

    subtitle: "Connect your business number",

    icon: MessageCircle,
  },

  {
    id: "notifications",

    label: "Notifications",

    subtitle: "Alerts & reminders",

    icon: Bell,
  },

  {
    id: "security",

    label: "Security",

    subtitle: "Password & access",

    icon: ShieldCheck,
  },
];

const initialSettings = {
  business_name: "",

  business_email: "",

  business_phone: "",

  business_address: "",

  logo_url: "",

  user_name: "",

  user_email: "",

  role: "",

  invoice_prefix: "BLX",

  next_invoice_number: 1,

  default_due_days: 7,

  gstin: "",

  default_tax_rate: 0,

  notify_email: true,

  notify_whatsapp: true,

  payment_reminders: true,
};

const inputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-violet-400 focus:ring-4 focus:ring-violet-50";

function Field({ label, icon: Icon, hint, children }) {
  return (
    <div className="min-w-0 space-y-2">
      <label className="text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </label>

      <div className="relative">
        {Icon && (
          <Icon
            size={16}
            className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
          />
        )}

        {children}
      </div>

      {hint && <p className="text-xs leading-5 text-slate-400">{hint}</p>}
    </div>
  );
}

function Panel({ title, description, children, action }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_12px_rgba(15,23,42,0.025)]">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-5 sm:px-7">
        <div>
          <h3 className="text-sm font-bold text-slate-900">{title}</h3>

          <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
        </div>

        {action}
      </div>

      <div className="space-y-6 p-5 sm:p-7">{children}</div>
    </section>
  );
}

function SaveButton({ saving, onClick, label = "Save changes" }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={saving}
      className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {saving ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        <Save size={16} />
      )}

      {saving ? "Saving..." : label}
    </button>
  );
}

function Toggle({ label, description, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-5 py-4 first:pt-0 last:pb-0">
      <div>
        <p className="text-sm font-semibold text-slate-800">{label}</p>

        <p className="mt-1 text-xs leading-5 text-slate-500">{description}</p>
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition ${
          checked ? "bg-violet-600" : "bg-slate-300"
        }`}
      >
        <span
          className={`absolute top-1 h-4 w-4 rounded-full bg-white shadow-sm transition-all ${
            checked ? "left-6" : "left-1"
          }`}
        />
      </button>
    </div>
  );
}

export default function Settings() {
  const [active, setActive] = useState("business");

  const [settings, setSettings] = useState(initialSettings);

  const [loading, setLoading] = useState(true);

  const [saving, setSaving] = useState(false);

  const [notice, setNotice] = useState(null);

  const [passwordVisible, setPasswordVisible] = useState(false);







  const [business, setBusiness] = useState({
    name: "",

    email: "",

    phone: "",

    address: "",

    logo_url: "",
  });

  const [account, setAccount] = useState({ name: "", email: "" });

  const [invoice, setInvoice] = useState({
    invoice_prefix: "BLX",

    default_due_days: 7,
  });

  const [payment, setPayment] = useState({
    bank_name: "",
    bank_account_holder: "",
    bank_account_number: "",
    bank_ifsc: "",
    bank_branch: "",
    upi_id: "",
    upi_qr_url: "",
    show_payment_details: false,
  });

  const [tax, setTax] = useState({
    gstin: "",

    gst_registration_type: "NOT_REGISTERED",

    gst_legal_name: "",

    gst_trade_name: "",

    gst_registered_address: "",

    state_code: "",

    state_name: "",

    gst_verification_status: "NOT_REQUIRED",

    gst_verified_at: null,

    gst_verification_provider: null,

    gst_taxpayer_type: "",

    default_tax_rate: 0,
  });

  const [gstVerifying, setGstVerifying] = useState(false);

  const [notifications, setNotifications] = useState({
    notify_email: true,

    notify_whatsapp: true,

    payment_reminders: true,
  });

  const [password, setPassword] = useState({
    currentPassword: "",

    newPassword: "",
  });

  const loadSettings = useCallback(async () => {
    try {
      setLoading(true);

      const response = await api.get("/settings");

      const data = response.data?.data ?? response.data;

      setSettings({ ...initialSettings, ...data });

      setBusiness({
        name: data.business_name || "",

        email: data.business_email || "",

        phone: data.business_phone || "",

        address: data.business_address || "",

        logo_url: data.logo_url || "",

        gst_taxpayer_type: data.gst_taxpayer_type || "",
      });

      setAccount({
        name: data.user_name || "",

        email: data.user_email || "",
      });

      setInvoice({
        invoice_prefix: data.invoice_prefix || "BLX",

        default_due_days: data.default_due_days ?? 7,
      });

      setPayment({
        bank_name: data.bank_name || "",
        bank_account_holder: data.bank_account_holder || "",
        bank_account_number: data.bank_account_number || "",
        bank_ifsc: data.bank_ifsc || "",
        bank_branch: data.bank_branch || "",
        upi_id: data.upi_id || "",
        upi_qr_url: data.upi_qr_url || "",
        show_payment_details:
          data.show_payment_details === true ||
          data.show_payment_details === 1 ||
          data.show_payment_details === "1",
      });

      setTax({
        gstin: data.gstin || "",

        gst_registration_type: data.gst_registration_type || "NOT_REGISTERED",

        gst_legal_name: data.gst_legal_name || "",

        gst_trade_name: data.gst_trade_name || "",

        gst_registered_address: data.gst_registered_address || "",

        state_code: data.state_code || "",

        state_name: data.state_name || "",

        gst_verification_status: data.gst_verification_status || "NOT_REQUIRED",

        gst_verified_at: data.gst_verified_at || null,

        gst_verification_provider: data.gst_verification_provider || null,

        default_tax_rate: data.default_tax_rate ?? 0,
      });

      setNotifications({
        notify_email:
          data.notify_email === true ||
          data.notify_email === 1 ||
          data.notify_email === "1",

        notify_whatsapp:
          data.notify_whatsapp === true ||
          data.notify_whatsapp === 1 ||
          data.notify_whatsapp === "1",

        payment_reminders:
          data.payment_reminders === true ||
          data.payment_reminders === 1 ||
          data.payment_reminders === "1",
      });
    } catch (error) {
      setNotice({
        type: "error",

        message: error.response?.data?.message || "Unable to load settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const update = (setter, key, value) => {
    setter((previous) => ({ ...previous, [key]: value }));
  };

  const saveSection = async (endpoint, payload) => {
    try {
      setSaving(true);

      setNotice(null);

      await api.patch(`/settings/${endpoint}`, payload);

      // Show a new shop name or logo at the top of the dashboard.
      if (endpoint === "business") refreshShop();

      setNotice({ type: "success", message: "Changes saved successfully." });

      await loadSettings();

      return true;
    } catch (error) {
      setNotice({
        type: "error",

        message:
          error.response?.data?.message || "Unable to save your changes.",
      });

      return false;
    } finally {
      setSaving(false);
    }
  };

  const saveGstSettings = async () => {
    try {
      setSaving(true);

      setNotice(null);

      const response = await api.patch("/settings/gst", {
        gst_registration_type: tax.gst_registration_type,

        gstin: tax.gstin,

        gst_legal_name: tax.gst_legal_name,

        gst_trade_name: tax.gst_trade_name,

        gst_registered_address: tax.gst_registered_address,

        state_code: tax.state_code,

        state_name: tax.state_name,

        default_tax_rate: tax.default_tax_rate,
      });

      if (!response.data?.success) {
        throw new Error(
          response.data?.message || "Unable to save GST settings.",
        );
      }

      setNotice({
        type: "success",

        message: "GST registration settings saved successfully.",
      });

      // Reload authoritative settings from the backend.

      const settingsResponse = await api.get("/settings");

      const savedSettings = settingsResponse.data?.data;

      if (savedSettings) {
        setTax((previous) => ({
          ...previous,

          ...savedSettings,
        }));
      }
    } catch (error) {
      const responseData = error.response?.data;

      setNotice({
        type: "error",

        message:
          responseData?.message ||
          error.message ||
          "Unable to save GST settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const verifyBusinessGstin = async () => {
    const gstin = tax.gstin.trim().toUpperCase();

    if (!gstin) {
      setNotice({
        type: "error",

        message: "Please enter your GSTIN first.",
      });

      return;
    }

    try {
      setGstVerifying(true);

      setNotice(null);

      const response = await api.post("/settings/gst/verify", {
        gstin,
      });

      const result = response.data;

      const data = result.data;

      if (!result.success || !data) {
        throw new Error("GST verification returned an invalid response.");
      }

      setTax((previous) => ({
        ...previous,

        gstin: data.gstin || gstin,

        gst_legal_name: data.legal_name || "",

        gst_trade_name: data.trade_name || "",

        gst_registered_address: data.address || "",

        state_code: data.state_code || "",

        state_name: data.address_details?.state || "",

        gst_verification_status: result.verification_status,

        gst_verification_provider: result.provider || null,

        gst_verified_at:
          result.is_active && !result.is_test ? new Date().toISOString() : null,

        gst_taxpayer_type: data.taxpayer_type || "",
      }));

      setNotice({
        type: "success",

        message:
          "GSTIN verified successfully. Review the returned business details before saving.",
      });
    } catch (error) {
      setNotice({
        type: "error",

        message:
          error.response?.data?.message ||
          error.message ||
          "GSTIN verification failed.",
      });
    } finally {
      setGstVerifying(false);
    }
  };

  const savePassword = async () => {
    if (!password.currentPassword || !password.newPassword) {
      setNotice({
        type: "error",

        message: "Please complete both password fields.",
      });

      return;
    }

    if (password.newPassword.length < 8 || password.newPassword.length > 72) {
      setNotice({
        type: "error",

        message: "New password must contain 8 to 72 characters.",
      });

      return;
    }

    const success = await saveSection("password", {
      current_password: password.currentPassword,

      new_password: password.newPassword,
    });

    if (success) {
      setPassword({
        currentPassword: "",

        newPassword: "",
      });
    }
  };

  const currentSection = sections.find((item) => item.id === active);

  const invoiceExample = `${invoice.invoice_prefix || "BLX"}-${String(
    Number(settings.next_invoice_number) || 1,
  ).padStart(4, "0")}`;

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex items-center gap-3 text-sm text-slate-500">
          <Loader2 size={19} className="animate-spin text-violet-600" />
          Preparing your workspace...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full">
      <div className="mx-auto max-w-[1440px] space-y-7">
        {/* Page header */}

        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-950">
              Settings
            </h1>

            <p className="mt-1.5 text-sm text-slate-500">
              Configure your business workspace and preferences.
            </p>
          </div>

          <button
            type="button"
            onClick={loadSettings}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-violet-200 hover:text-violet-700"
          >
            <RefreshCw size={15} />
            Refresh
          </button>
        </header>

        {/* Workspace identity strip */}

        <div className="grid gap-4 md:grid-cols-[1fr_auto]">
          <div className="flex min-w-0 items-center gap-4 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-slate-950 text-xl font-bold text-white">
              {business.logo_url ? (
                <img
                  src={business.logo_url}
                  alt="Business logo"
                  className="h-full w-full object-cover"
                />
              ) : (
                (business.name || "B").charAt(0).toUpperCase()
              )}
            </div>

            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Active workspace
              </p>

              <h2 className="mt-1 truncate text-lg font-bold text-slate-900">
                {business.name || "Your Business"}
              </h2>

              <p className="truncate text-xs text-slate-500">
                {business.email || "Business email not configured"}
              </p>
            </div>

            <div className="ml-auto hidden items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Workspace
            </div>
          </div>

          <div className="flex items-center justify-between gap-5 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-sm md:min-w-[230px]">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Next invoice
              </p>

              <p className="mt-1 text-lg font-bold tracking-tight text-slate-900">
                {invoiceExample}
              </p>
            </div>

            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600">
              <FileText size={19} />
            </div>
          </div>
        </div>

        {/* Notice */}

        {notice && (
          <div
            className={`flex items-center gap-3 rounded-xl border px-4 py-3 text-sm ${
              notice.type === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {notice.type === "success" ? (
              <CheckCircle2 size={17} />
            ) : (
              <AlertCircle size={17} />
            )}

            <span>{notice.message}</span>

            <button
              type="button"
              onClick={() => setNotice(null)}
              className="ml-auto text-xs font-semibold opacity-70 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Main settings workspace */}

        <div className="grid items-start gap-6 xl:grid-cols-[245px_minmax(0,1fr)_270px]">
          {/* Navigation */}

          <aside className="rounded-2xl border border-slate-200/80 bg-white p-3 shadow-sm">
            <div className="px-3 pb-3 pt-2">
              <p className="text-xs font-bold uppercase tracking-[0.16em] text-slate-400">
                Preferences
              </p>
            </div>

            <nav className="grid grid-cols-2 gap-1 sm:grid-cols-3 xl:grid-cols-1">
              {sections.map((section) => {
                const Icon = section.icon;

                const selected = active === section.id;

                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => {
                      setActive(section.id);

                      setNotice(null);
                    }}
                    className={`group flex min-w-0 items-center gap-3 rounded-xl px-3 py-3 text-left transition ${
                      selected
                        ? "bg-slate-950 text-white shadow-md shadow-slate-200"
                        : "text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <span
                      className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                        selected
                          ? "bg-white/10 text-violet-300"
                          : "bg-slate-100 text-slate-500 group-hover:text-violet-600"
                      }`}
                    >
                      <Icon size={17} />
                    </span>

                    <span className="min-w-0">
                      <span className="block truncate text-xs font-semibold sm:text-sm">
                        {section.label}
                      </span>

                      <span
                        className={`hidden truncate text-xs xl:block ${
                          selected ? "text-slate-400" : "text-slate-400"
                        }`}
                      >
                        {section.subtitle}
                      </span>
                    </span>

                    {selected && (
                      <ChevronRight
                        size={15}
                        className="ml-auto hidden shrink-0 text-violet-300 xl:block"
                      />
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="mt-4 hidden rounded-xl bg-[#f7f7fb] p-4 xl:block">
              <div className="mb-2 flex items-center gap-2 text-slate-700">
                <ShieldCheck size={16} className="text-violet-600" />

                <span className="text-xs font-bold">Your data, protected</span>
              </div>

              <p className="text-xs leading-5 text-slate-500">
                Your workspace settings are associated with your business
                account.
              </p>
            </div>
          </aside>

          {/* Main form area */}

          <main className="min-w-0 space-y-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-400">
                  <span>Settings</span>

                  <ChevronRight size={12} />

                  <span className="text-violet-600">
                    {currentSection?.label}
                  </span>
                </div>

                <h2 className="mt-2 text-xl font-bold tracking-tight text-slate-950">
                  {currentSection?.label} settings
                </h2>

                <p className="mt-1 text-xs text-slate-500">
                  {currentSection?.subtitle}
                </p>
              </div>

              <div className="hidden h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600 sm:flex">
                {currentSection && <currentSection.icon size={19} />}
              </div>
            </div>

            {active === "business" && (
              <Panel
                title="Business identity"
                description="Manage the public details associated with your business."
              >
                <div className="flex flex-col gap-4 rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center">
                  <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-400">
                    {business.logo_url ? (
                      <img
                        src={business.logo_url}
                        alt="Business logo"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Building2 size={25} />
                    )}
                  </div>

                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-800">
                      Business logo
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      Add a publicly accessible image URL to preview your logo.
                    </p>
                  </div>

                  <span className="sm:ml-auto inline-flex items-center gap-1.5 self-start rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-500 ring-1 ring-slate-200">
                    <Camera size={13} /> URL only
                  </span>
                </div>

                <Field label="Logo image URL">
                  <input
                    className={inputClass}
                    value={business.logo_url}
                    onChange={(e) =>
                      update(setBusiness, "logo_url", e.target.value)
                    }
                    placeholder="https://yourwebsite.com/logo.png"
                  />
                </Field>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Business name" icon={Building2}>
                    <input
                      className={`${inputClass} pl-10`}
                      value={business.name}
                      onChange={(e) =>
                        update(setBusiness, "name", e.target.value)
                      }
                      placeholder="Your business name"
                    />
                  </Field>

                  <Field label="Business email" icon={Mail}>
                    <input
                      type="email"
                      className={`${inputClass} pl-10`}
                      value={business.email}
                      onChange={(e) =>
                        update(setBusiness, "email", e.target.value)
                      }
                      placeholder="business@example.com"
                    />
                  </Field>

                  <Field label="Phone number" icon={Phone}>
                    <input
                      className={`${inputClass} pl-10`}
                      value={business.phone}
                      onChange={(e) =>
                        update(setBusiness, "phone", e.target.value)
                      }
                      placeholder="+91 98765 43210"
                    />
                  </Field>

                  <Field label="Business address" icon={MapPin}>
                    <input
                      className={`${inputClass} pl-10`}
                      value={business.address}
                      onChange={(e) =>
                        update(setBusiness, "address", e.target.value)
                      }
                      placeholder="Enter business address"
                    />
                  </Field>
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton
                    saving={saving}
                    onClick={() => saveSection("business", business)}
                  />
                </div>
              </Panel>
            )}

            {active === "payments" && (
              <Panel
                title="Bank & payment details"
                description="Add the payment information customers can use to pay your invoices."
              >
                <div className="rounded-xl border border-violet-100 bg-violet-50/70 p-4">
                  <p className="text-xs leading-5 text-violet-800">
                    These details are saved for this business. They will be
                    included on invoices only when the display option below is
                    enabled.
                  </p>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Bank name">
                    <input
                      className={inputClass}
                      value={payment.bank_name}
                      onChange={(e) =>
                        update(setPayment, "bank_name", e.target.value)
                      }
                      maxLength={150}
                      placeholder="e.g. State Bank of India"
                    />
                  </Field>
                  <Field label="Account holder name">
                    <input
                      className={inputClass}
                      value={payment.bank_account_holder}
                      onChange={(e) =>
                        update(
                          setPayment,
                          "bank_account_holder",
                          e.target.value,
                        )
                      }
                      maxLength={150}
                      placeholder="Name as registered with the bank"
                    />
                  </Field>
                  <Field label="Account number">
                    <input
                      className={inputClass}
                      value={payment.bank_account_number}
                      onChange={(e) =>
                        update(
                          setPayment,
                          "bank_account_number",
                          e.target.value,
                        )
                      }
                      maxLength={34}
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="Enter bank account number"
                    />
                  </Field>
                  <Field
                    label="IFSC code"
                    hint="Format: 4 letters, 0, followed by 6 letters or numbers."
                  >
                    <input
                      className={inputClass}
                      value={payment.bank_ifsc}
                      onChange={(e) =>
                        update(
                          setPayment,
                          "bank_ifsc",
                          e.target.value.toUpperCase(),
                        )
                      }
                      maxLength={11}
                      autoCapitalize="characters"
                      placeholder="SBIN0001234"
                    />
                  </Field>
                  <Field label="Bank branch">
                    <input
                      className={inputClass}
                      value={payment.bank_branch}
                      onChange={(e) =>
                        update(setPayment, "bank_branch", e.target.value)
                      }
                      maxLength={150}
                      placeholder="Branch name"
                    />
                  </Field>
                  <Field label="UPI ID">
                    <input
                      className={inputClass}
                      value={payment.upi_id}
                      onChange={(e) =>
                        update(setPayment, "upi_id", e.target.value)
                      }
                      maxLength={100}
                      placeholder="business@upi"
                    />
                  </Field>
                </div>

                <Field
                  label="UPI QR image URL"
                  hint="Optional. Enter a publicly accessible HTTPS image URL. File upload is not supported."
                >
                  <input
                    type="url"
                    className={inputClass}
                    value={payment.upi_qr_url}
                    onChange={(e) =>
                      update(setPayment, "upi_qr_url", e.target.value)
                    }
                    maxLength={2048}
                    placeholder="https://example.com/upi-qr.png"
                  />
                </Field>

                {payment.upi_qr_url.trim() && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                    <p className="mb-3 text-xs font-semibold text-slate-600">
                      QR image preview
                    </p>
                    <img
                      src={payment.upi_qr_url}
                      alt="UPI QR code preview"
                      referrerPolicy="no-referrer"
                      className="h-36 w-36 rounded-lg border border-slate-200 bg-white object-contain"
                      onError={(e) => {
                        e.currentTarget.style.display = "none";
                      }}
                    />
                  </div>
                )}

                <div className="border-t border-slate-100 pt-2">
                  <Toggle
                    label="Show payment details on invoices"
                    description="When enabled, the bank and UPI details saved above can be displayed on invoice printouts."
                    checked={payment.show_payment_details}
                    onChange={(value) =>
                      update(setPayment, "show_payment_details", value)
                    }
                  />
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton
                    saving={saving}
                    onClick={() => saveSection("payment", payment)}
                  />
                </div>
              </Panel>
            )}

            {active === "account" && (
              <Panel
                title="Personal information"
                description="Manage the details connected to your Balnex login."
              >
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Full name" icon={UserRound}>
                    <input
                      className={`${inputClass} pl-10`}
                      value={account.name}
                      onChange={(e) =>
                        update(setAccount, "name", e.target.value)
                      }
                      placeholder="Your full name"
                    />
                  </Field>

                  <Field label="Email address" icon={Mail}>
                    <input
                      type="email"
                      className={`${inputClass} pl-10`}
                      value={account.email}
                      onChange={(e) =>
                        update(setAccount, "email", e.target.value)
                      }
                      placeholder="you@example.com"
                    />
                  </Field>
                </div>

                <div className="rounded-xl bg-slate-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-400">
                    Account role
                  </p>

                  <p className="mt-1 text-sm font-bold capitalize text-slate-800">
                    {settings.role || "User"}
                  </p>
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton
                    saving={saving}
                    onClick={() => saveSection("account", account)}
                  />
                </div>
              </Panel>
            )}

            {active === "invoice" && (
              <Panel
                title="Invoice preferences"
                description="Set your invoice numbering format and default payment terms."
              >
                <Field
                  label="Invoice prefix"
                  icon={Hash}
                  hint="This prefix is used when generating new invoice numbers."
                >
                  <input
                    className={`${inputClass} pl-10`}
                    value={invoice.invoice_prefix}
                    onChange={(e) =>
                      update(
                        setInvoice,

                        "invoice_prefix",

                        e.target.value.toUpperCase(),
                      )
                    }
                    placeholder="BLX"
                    maxLength={12}
                  />
                </Field>

                <div className="rounded-xl bg-brand-950 p-5 text-white [--color-slate-400:var(--color-brand-200)] [--color-slate-500:var(--color-brand-200)]">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold text-slate-400">
                      Invoice number preview
                    </p>

                    <FileText size={17} className="text-violet-300" />
                  </div>

                  <p className="mt-3 text-2xl font-bold tracking-wide">
                    {invoiceExample}
                  </p>

                  <p className="mt-1 text-xs text-slate-400">
                    Next invoice sequence
                  </p>
                </div>

                <Field
                  label="Default payment due period"
                  icon={CalendarDays}
                  hint="Used when an invoice is created without a custom due date."
                >
                  <select
                    className={`${inputClass} pl-10`}
                    value={invoice.default_due_days}
                    onChange={(e) =>
                      update(
                        setInvoice,

                        "default_due_days",

                        Number(e.target.value),
                      )
                    }
                  >
                    {[0, 7, 14, 15, 30, 45, 60].map((days) => (
                      <option key={days} value={days}>
                        {days === 0 ? "Due immediately" : `${days} days`}
                      </option>
                    ))}
                  </select>
                </Field>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton
                    saving={saving}
                    onClick={() => saveSection("invoice", invoice)}
                  />
                </div>
              </Panel>
            )}

            {active === "tax" && (
              <Panel
                title="Tax configuration"
                description="Configure the GST information and default tax rate for your business."
              >
                <Field label="GST registration type">
                  <select
                    className={inputClass}
                    value={tax.gst_registration_type}
                    onChange={(e) =>
                      update(setTax, "gst_registration_type", e.target.value)
                    }
                  >
                    <option value="NOT_REGISTERED">Not Registered</option>

                    <option value="REGULAR">Regular</option>

                    <option
                      value="COMPOSITION"
                      disabled={
                        tax.gst_verification_status === "VERIFIED" &&
                        (tax.gst_taxpayer_type || "").toLowerCase() !==
                          "composition"
                      }
                    >
                      Composition
                    </option>
                  </select>
                </Field>

                <Field
                  label="GST identification number (GSTIN)"
                  icon={Receipt}
                  hint="Enter your 15-character GSTIN, if registered."
                >
                  <div className="flex flex-col gap-3 sm:flex-row">
                    <input
                      className={`${inputClass} pl-10 flex-1`}
                      value={tax.gstin}
                      onChange={(e) => {
                        const value = e.target.value.toUpperCase();

                        update(setTax, "gstin", value);

                        if (value !== tax.gstin) {
                          update(
                            setTax,

                            "gst_verification_status",

                            "NOT_VERIFIED",
                          );
                        }
                      }}
                      placeholder="Enter GSTIN"
                      maxLength={15}
                    />

                    <button
                      type="button"
                      onClick={verifyBusinessGstin}
                      disabled={gstVerifying || tax.gstin.trim().length !== 15}
                      className="rounded-xl bg-violet-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {gstVerifying ? "Verifying..." : "Verify GSTIN"}
                    </button>
                  </div>
                </Field>

                {tax.gst_verification_status === "VERIFIED" && (
                  <div className="rounded-xl border border-green-200 bg-green-50 p-4">
                    <div className="flex items-center gap-2 font-semibold text-green-700">
                      <CheckCircle2 size={18} />
                      GSTIN Verified
                    </div>

                    <p className="mt-1 text-sm text-green-700">
                      Your business GSTIN has been successfully verified.
                    </p>
                  </div>
                )}

                {tax.gst_verification_status === "INACTIVE" && (
                  <p className="text-sm text-red-600">
                    This GSTIN is not currently active.
                  </p>
                )}

                {tax.gst_legal_name && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                    <p className="font-semibold text-slate-800">
                      Retrieved GST Registration Details
                    </p>

                    <div>
                      <p className="text-xs text-slate-500">Legal Name</p>

                      <p className="font-medium">{tax.gst_legal_name}</p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">Trade Name</p>

                      <p className="font-medium">
                        {tax.gst_trade_name || "Not provided"}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">
                        Registered Address
                      </p>

                      <p className="font-medium">
                        {tax.gst_registered_address}
                      </p>
                    </div>

                    <div>
                      <p className="text-xs text-slate-500">State</p>

                      <p className="font-medium">
                        {tax.state_name} ({tax.state_code})
                      </p>
                    </div>
                  </div>
                )}

                <div>
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Default tax rate
                  </p>

                  <p className="mt-1 text-xs text-slate-400">
                    Choose the default rate for your business.
                  </p>

                  <div className="mt-4 grid grid-cols-3 gap-3 sm:grid-cols-5">
                    {[0, 5, 12, 18, 28].map((rate) => (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => update(setTax, "default_tax_rate", rate)}
                        className={`rounded-xl border p-4 text-center transition ${
                          Number(tax.default_tax_rate) === rate
                            ? "border-violet-500 bg-violet-50 text-violet-700 ring-2 ring-violet-100"
                            : "border-slate-200 bg-white text-slate-600 hover:border-violet-200"
                        }`}
                      >
                        <Percent size={16} className="mx-auto mb-2" />

                        <span className="text-lg font-bold">{rate}%</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton saving={saving} onClick={saveGstSettings} />
                </div>
              </Panel>
            )}

            {active === "whatsapp" && (
              <Panel
                title="WhatsApp Business connection"
                description="Connect your own WhatsApp Business number to send payment reminders."
              >
                <WhatsAppSetup />
              </Panel>
            )}

            {active === "notifications" && (
              <Panel
                title="Notification preferences"
                description="Choose how Balnex handles notifications and payment reminders."
              >
                <div className="divide-y divide-slate-100">
                  <Toggle
                    label="Email notifications"
                    description="Receive account and payment notifications by email."
                    checked={notifications.notify_email}
                    onChange={(value) =>
                      update(setNotifications, "notify_email", value)
                    }
                  />

                  <Toggle
                    label="WhatsApp notifications"
                    description="Enable WhatsApp notifications where supported."
                    checked={notifications.notify_whatsapp}
                    onChange={(value) =>
                      update(setNotifications, "notify_whatsapp", value)
                    }
                  />

                  <Toggle
                    label="Payment reminders"
                    description="Enable payment reminder functionality."
                    checked={notifications.payment_reminders}
                    onChange={(value) =>
                      update(setNotifications, "payment_reminders", value)
                    }
                  />
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton
                    saving={saving}
                    onClick={() => saveSection("notifications", notifications)}
                  />
                </div>
              </Panel>
            )}

            {active === "security" && (
              <Panel
                title="Password & security"
                description="Change your password to help protect your account."
              >
                <Field label="Current password" icon={LockKeyhole}>
                  <input
                    type="password"
                    className={`${inputClass} pl-10`}
                    value={password.currentPassword}
                    onChange={(e) =>
                      update(setPassword, "currentPassword", e.target.value)
                    }
                    placeholder="Enter current password"
                  />
                </Field>

                <Field
                  label="New password"
                  icon={LockKeyhole}
                  hint="Use at least 8 characters."
                >
                  <div className="relative">
                    <input
                      type={passwordVisible ? "text" : "password"}
                      className={`${inputClass} pl-10 pr-12`}
                      value={password.newPassword}
                      onChange={(e) =>
                        update(setPassword, "newPassword", e.target.value)
                      }
                      placeholder="Enter new password"
                    />

                    <button
                      type="button"
                      onClick={() => setPasswordVisible(!passwordVisible)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {passwordVisible ? (
                        <EyeOff size={17} />
                      ) : (
                        <Eye size={17} />
                      )}
                    </button>
                  </div>
                </Field>

                <div className="rounded-xl border border-amber-100 bg-amber-50 p-4">
                  <div className="flex gap-3">
                    <ShieldCheck
                      size={18}
                      className="shrink-0 text-amber-600"
                    />

                    <div>
                      <p className="text-xs font-bold text-amber-800">
                        Security recommendation
                      </p>

                      <p className="mt-1 text-xs leading-5 text-amber-700">
                        Use a unique password and never share your account
                        credentials.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end border-t border-slate-100 pt-5">
                  <SaveButton saving={saving} onClick={savePassword} />
                </div>

                <GoogleAccount />
              </Panel>
            )}
          </main>

          {/* Context / preview panel */}

          <aside className="space-y-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Workspace preview
                </p>

                <ArrowUpRight size={15} className="text-slate-400" />
              </div>

              <div className="mt-5 flex items-center gap-3">
                <div className="flex h-11 w-11 items-center justify-center overflow-hidden rounded-xl bg-slate-950 font-bold text-white">
                  {business.logo_url ? (
                    <img
                      src={business.logo_url}
                      alt="Business logo"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    (business.name || "B").charAt(0).toUpperCase()
                  )}
                </div>

                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-slate-900">
                    {business.name || "Your Business"}
                  </p>

                  <p className="truncate text-xs text-slate-400">
                    {business.email || "No business email"}
                  </p>
                </div>
              </div>

              <div className="my-5 border-t border-slate-100" />

              <div className="space-y-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Invoice format
                  </p>

                  <p className="mt-1.5 text-sm font-bold text-slate-800">
                    {invoiceExample}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Payment terms
                  </p>

                  <p className="mt-1.5 text-sm font-bold text-slate-800">
                    {invoice.default_due_days === 0
                      ? "Due immediately"
                      : `${invoice.default_due_days} days`}
                  </p>
                </div>

                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Default tax
                  </p>

                  <p className="mt-1.5 text-sm font-bold text-slate-800">
                    {tax.default_tax_rate}%
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl bg-brand-950 p-5 text-white [--color-slate-400:var(--color-brand-200)] [--color-slate-500:var(--color-brand-200)]">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 text-violet-300">
                <ShieldCheck size={18} />
              </div>

              <h3 className="mt-4 text-sm font-bold">Business workspace</h3>

              <p className="mt-2 text-xs leading-5 text-slate-400">
                Keep your business profile, invoice preferences and notification
                settings up to date.
              </p>
            </div>

            <p className="px-1 text-center text-xs text-slate-400">
              Balnex · Workspace configuration
            </p>
          </aside>
        </div>

        <footer className="border-t border-slate-200 py-4 text-center text-xs text-slate-400">
          Balnex Workspace Settings
        </footer>
      </div>
    </div>
  );
}
