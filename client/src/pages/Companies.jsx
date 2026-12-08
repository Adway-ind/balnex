import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../services/api";
import { useAddFromInvoice } from "../lib/invoiceDraft";
import InvoicePlaces from "../components/InvoicePlaces";
import { PlanLimit } from "../components/PlanUsage";
import SendOptions from "../components/SendOptions";
import { downloadInvoice, shareInvoice } from "../lib/shareInvoice";
import { apiError } from "../lib/shop";
import Invoices from "./Invoices";
import Payments from "./Payments";
import {
  Building2,
  Plus,
  Search,
  X,
  RefreshCw,
  FileText,
  Wallet,
  CircleDollarSign,
  Eye,
  AlertCircle,
  LoaderCircle,
  Phone,
  Mail,
  CalendarDays,
  Receipt,
  MessageCircle,
  BadgeCheck,
  ShieldCheck,
  Pencil,
  Save,
  Download,
  Share2,
  ReceiptText,
} from "lucide-react";

const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);

const formatDate = (value) => {
  if (!value) return "—";

  const date = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T12:00:00` : value,
  );

  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
};

const getOutstanding = (invoice) => {
  if (invoice.outstanding_balance != null) {
    return Math.max(0, Number(invoice.outstanding_balance) || 0);
  }

  return Math.max(
    0,
    (Number(invoice.total_amount) || 0) - (Number(invoice.total_paid) || 0),
  );
};

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const GST_STATE_NAMES = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "25": "Daman and Diu",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "97": "Other Territory",
};

const resolveGstState = (gstin, providerStateCode) => {
  const gstinStateCode = String(gstin || "").trim().slice(0, 2);
  const providerCode = String(providerStateCode || "").trim().padStart(2, "0");

  if (!/^\d{2}$/.test(gstinStateCode)) {
    throw new Error("The GSTIN does not contain a valid state code.");
  }

  if (providerCode && providerCode !== gstinStateCode) {
    throw new Error("The GST verification provider returned a state code that does not match the GSTIN.");
  }

  const stateName = GST_STATE_NAMES[gstinStateCode];
  if (!stateName) {
    throw new Error(`GST state code ${gstinStateCode} is not mapped. Please contact support before saving this company.`);
  }

  return { state_code: gstinStateCode, state_name: stateName };
};

const EMPTY_COMPANY_FORM = {
  name: "",
  phone: "",
  email: "",
  gstin: "",
  gst_legal_name: "",
  gst_trade_name: "",
  gst_registered_address: "",
  state_code: "",
  state_name: "",
  whatsapp_consent: false,
};

const getStatus = (invoice) => {
  const outstanding = getOutstanding(invoice);

  if (outstanding <= 0.009) return "PAID";
  if ((Number(invoice.total_paid) || 0) > 0) return "PARTIAL";

  return invoice.payment_status || "UNPAID";
};

export default function Companies() {
  const [companies, setCompanies] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [selectedCompany, setSelectedCompany] = useState(null);

  const [creatingInvoiceFor, setCreatingInvoiceFor] = useState(null);
  const [recordingPaymentFor, setRecordingPaymentFor] = useState(null);

  const [selectedInvoice, setSelectedInvoice] = useState(null);
  // The invoice to send or share, and how.
  const [sending, setSending] = useState(null);
  const [invoiceDetailLoading, setInvoiceDetailLoading] = useState(false);
  const [invoiceDetailError, setInvoiceDetailError] = useState("");
  const [invoiceDownloadingId, setInvoiceDownloadingId] = useState(null);
  const [invoiceSharingId, setInvoiceSharingId] = useState(null);

  const [search, setSearch] = useState("");
  const [filterOutstandingOnly, setFilterOutstandingOnly] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showEditForm, setShowEditForm] = useState(false);
  const [editForm, setEditForm] = useState(EMPTY_COMPANY_FORM);
  const [editGstVerified, setEditGstVerified] = useState(false);
  const [editGstVerifying, setEditGstVerifying] = useState(false);
  const [editGstError, setEditGstError] = useState("");

  const [form, setForm] = useState(EMPTY_COMPANY_FORM);
  const [gstVerifying, setGstVerifying] = useState(false);
  const [gstVerification, setGstVerification] = useState(null);
  const [gstError, setGstError] = useState("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Opened from an invoice: go back to it after adding the company.
  const fromInvoice = useAddFromInvoice(() => setShowAddForm(true));

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");

    try {
      const [companyResponse, invoiceResponse] = await Promise.all([
        api.get("/customers", { params: { type: "COMPANY" } }),
        api.get("/invoices"),
      ]);

      const companyData = companyResponse.data?.data;
      const invoiceData = invoiceResponse.data?.data;

      if (!Array.isArray(companyData) || !Array.isArray(invoiceData)) {
        throw new Error("The API returned an unexpected response format.");
      }

      setCompanies(companyData);
      setInvoices(invoiceData);

      setSelectedCompany((current) => {
        if (!current) return null;

        return (
          companyData.find(
            (company) => Number(company.id) === Number(current.id),
          ) || null
        );
      });
    } catch (err) {
      console.error("Failed to load companies:", err);
      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to load company data. Check whether the backend is running.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredCompanies = useMemo(() => {
    const query = search.trim().toLowerCase();

    return companies.filter((company) => {
      const matchesSearch =
        !query ||
        [company.name, company.phone, company.email].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(query),
        );

      const matchesFilter = filterOutstandingOnly
        ? Number(company.outstanding_balance) > 0
        : true;

      return matchesSearch && matchesFilter;
    });
  }, [companies, search, filterOutstandingOnly]);

  const companyInvoices = useMemo(() => {
    if (!selectedCompany) return [];

    return invoices
      .filter(
        (invoice) => Number(invoice.customer_id) === Number(selectedCompany.id),
      )
      .sort((a, b) => {
        const dateA = new Date(a.invoice_date || 0).getTime();
        const dateB = new Date(b.invoice_date || 0).getTime();

        return dateB - dateA;
      });
  }, [invoices, selectedCompany]);

  const totals = useMemo(() => {
    return companies.reduce(
      (result, company) => {
        result.billed += Number(company.total_billed) || 0;
        result.paid += Number(company.total_paid) || 0;
        result.outstanding += Number(company.outstanding_balance) || 0;
        return result;
      },
      { billed: 0, paid: 0, outstanding: 0 },
    );
  }, [companies]);

  const viewInvoiceDetails = async (invoice) => {
    if (!invoice?.id) {
      setInvoiceDetailError("Invalid invoice selected.");
      return;
    }

    setSelectedInvoice(null);
    setInvoiceDetailError("");
    setInvoiceDetailLoading(true);

    try {
      const response = await api.get(`/invoices/${invoice.id}`);
      const data = response.data?.data;

      if (!response.data?.success || !data) {
        throw new Error("Unable to load invoice details.");
      }

      setSelectedInvoice(data);
    } catch (err) {
      setInvoiceDetailError(
        err.response?.data?.message ||
          err.response?.data?.error ||
          err.message ||
          "Unable to load invoice details.",
      );
    } finally {
      setInvoiceDetailLoading(false);
    }
  };

  const downloadInvoicePdf = async (invoice, showPending) => {
    if (!invoice?.id || invoiceDownloadingId !== null || invoiceSharingId !== null) return;

    setInvoiceDownloadingId(invoice.id);
    setError("");
    setSuccess("");

    try {
      setSuccess(await downloadInvoice(invoice, showPending));
    } catch (err) {
      setError(apiError(err, "Unable to download invoice PDF."));
    } finally {
      setInvoiceDownloadingId(null);
    }
  };

  const shareInvoiceOnWhatsApp = async (invoice, showPending) => {
    if (!invoice?.id || invoiceDownloadingId !== null || invoiceSharingId !== null) return;

    setInvoiceSharingId(invoice.id);
    setError("");
    setSuccess("");

    try {
      setSuccess(
        await shareInvoice({
          invoice,
          customerName: invoice.customer_name || selectedCompany?.name,
          phone: invoice.customer_phone || selectedCompany?.phone,
          showPending,
        }),
      );
    } catch (err) {
      setError(apiError(err, "Unable to share the invoice."));
    } finally {
      setInvoiceSharingId(null);
    }
  };

  const handleVerifyGst = async () => {
    const gstin = String(form.gstin || "").trim().toUpperCase();

    setGstError("");
    setGstVerification(null);

    if (!GSTIN_REGEX.test(gstin)) {
      setGstError("Enter a valid 15-character GSTIN.");
      return;
    }

    setGstVerifying(true);

    try {
      const response = await api.post("/customers/gst-lookup", { gstin });
      const result = response.data;
      const gstData = result?.data;

      if (!result?.success || !gstData) {
        throw new Error(result?.message || "GST verification failed.");
      }

      // A sandbox/test lookup or inactive GST registration is not accepted.
      if (
        result.verification_status !== "VERIFIED" ||
        result.is_test === true ||
        result.is_active !== true
      ) {
        setGstVerification({
          status: result.verification_status || "FAILED",
          isActive: result.is_active === true,
          isTest: result.is_test === true,
        });
        setGstError(
          result.is_test
            ? "This is a sandbox GSTIN result. A real GSTIN verification is required."
            : "This GSTIN is not currently active. Verify an active GSTIN to continue.",
        );
        return;
      }

      const legalName = gstData.legal_name || "";
      const tradeName = gstData.trade_name || "";
      const registeredAddress =
        typeof gstData.address === "string" ? gstData.address : "";
      const gstState = resolveGstState(gstin, gstData.state_code);

      setForm((current) => ({
        ...current,
        gstin,
        name: legalName || tradeName || current.name,
        gst_legal_name: legalName,
        gst_trade_name: tradeName,
        gst_registered_address: registeredAddress,
        state_code: gstState.state_code,
        state_name: gstState.state_name,
      }));

      setGstVerification({
        status: "VERIFIED",
        isActive: true,
        isTest: false,
        provider: result.provider || "gstinapi.in",
      });
      setGstError("");
    } catch (err) {
      console.error("GST verification failed:", err);
      setGstError(
        err.response?.data?.message ||
          err.message ||
          "Unable to verify this GSTIN. Please try again.",
      );
      setGstVerification(null);
    } finally {
      setGstVerifying(false);
    }
  };

  const handleAddCompany = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (
      !GSTIN_REGEX.test(String(form.gstin || "").trim().toUpperCase()) ||
      gstVerification?.status !== "VERIFIED" ||
      gstVerification?.isActive !== true ||
      gstVerification?.isTest === true
    ) {
      setGstError("Verify an active GSTIN before saving this company.");
      return;
    }

    if (!/^\d{2}$/.test(String(form.state_code || "")) || !form.state_name) {
      setGstError("GST state details are missing. Verify the GSTIN again before saving.");
      return;
    }

    setSaving(true);

    try {
      const response = await api.post("/customers", {
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim() || null,
        gstin: form.gstin.trim().toUpperCase(),
        gst_legal_name: form.gst_legal_name.trim() || null,
        gst_trade_name: form.gst_trade_name.trim() || null,
        gst_registered_address: form.gst_registered_address.trim() || null,
        state_code: form.state_code,
        state_name: form.state_name,
        whatsapp_consent: form.whatsapp_consent,
        customer_type: "COMPANY",
      });

      const created = response.data?.data;

      if (!created?.id) {
        throw new Error(
          "The company was saved, but its ID was missing in the response.",
        );
      }

      if (fromInvoice.finish(created.id)) return;

      setForm(EMPTY_COMPANY_FORM);
      setGstVerification(null);
      setGstError("");

      setShowAddForm(false);
      setSuccess("Company account registered successfully.");

      await loadData();

      setSelectedCompany({
        ...created,
        customer_type: "COMPANY",
        total_billed: 0,
        total_paid: 0,
        outstanding_balance: 0,
      });
    } catch (err) {
      console.error("Failed to add company:", err);
      setError(
        err.response?.data?.message || err.message || "Unable to add company.",
      );
    } finally {
      setSaving(false);
    }
  };

  const openEditCompany = (company) => {
    setEditForm({
      name: company.name || "",
      phone: company.phone || "",
      email: company.email || "",
      gstin: company.gstin || "",
      gst_legal_name: company.gst_legal_name || company.legal_name || "",
      gst_trade_name: company.gst_trade_name || company.trade_name || "",
      gst_registered_address:
        company.gst_registered_address || company.address || "",
      state_code: company.state_code || "",
      state_name: company.state_name || "",
      whatsapp_consent:
        company.whatsapp_consent === true ||
        company.whatsapp_consent === 1 ||
        company.whatsapp_consent === "1",
      voice_call_consent:
        company.voice_call_consent === true ||
        company.voice_call_consent === 1 ||
        company.voice_call_consent === "1",
    });
    setEditGstVerified(false);
    setEditGstError("");
    setShowEditForm(true);
  };

  const handleVerifyEditGst = async () => {
    const gstin = String(editForm.gstin || "").trim().toUpperCase();
    setEditGstError("");
    setEditGstVerified(false);

    if (!GSTIN_REGEX.test(gstin)) {
      setEditGstError("Enter a valid 15-character GSTIN.");
      return;
    }

    setEditGstVerifying(true);
    try {
      const response = await api.post("/customers/gst-lookup", { gstin });
      const result = response.data;
      const data = result?.data;

      if (!result?.success || !data) {
        throw new Error(result?.message || "GST verification failed.");
      }
      if (
        result.verification_status !== "VERIFIED" ||
        result.is_test === true ||
        result.is_active !== true
      ) {
        throw new Error(
          result.is_test
            ? "Sandbox GSTIN results cannot be saved."
            : "Only an active GST registration can be saved.",
        );
      }

      const gstState = resolveGstState(gstin, data.state_code);

      setEditForm((current) => ({
        ...current,
        gstin,
        gst_legal_name: data.legal_name || "",
        gst_trade_name: data.trade_name || "",
        gst_registered_address:
          typeof data.address === "string" ? data.address : "",
        state_code: gstState.state_code,
        state_name: gstState.state_name,
      }));
      setEditGstVerified(true);
    } catch (err) {
      setEditGstError(
        err.response?.data?.message || err.message || "GST verification failed.",
      );
    } finally {
      setEditGstVerifying(false);
    }
  };

  const handleUpdateCompany = async (event) => {
    event.preventDefault();
    if (!selectedCompany) return;

    const name = editForm.name.trim();
    const phone = editForm.phone.trim();
    const email = editForm.email.trim();

    if (!name) return setError("Company name is required.");
    if (!phone) return setError("Company phone number is required.");
    if (!/^[+\d][\d\s()-]{6,19}$/.test(phone)) {
      return setError("Invalid phone number format.");
    }

    const originalGstin = String(selectedCompany.gstin || "").trim().toUpperCase();
    const nextGstin = String(editForm.gstin || "").trim().toUpperCase();
    const originalLegal = selectedCompany.gst_legal_name || selectedCompany.legal_name || "";
    const originalTrade = selectedCompany.gst_trade_name || selectedCompany.trade_name || "";
    const originalAddress = selectedCompany.gst_registered_address || selectedCompany.address || "";
    const originalStateCode = String(selectedCompany.state_code || "");
    const originalStateName = String(selectedCompany.state_name || "");
    const gstChanged =
      nextGstin !== originalGstin ||
      editForm.gst_legal_name !== originalLegal ||
      editForm.gst_trade_name !== originalTrade ||
      editForm.gst_registered_address !== originalAddress ||
      String(editForm.state_code || "") !== originalStateCode ||
      String(editForm.state_name || "") !== originalStateName;

    if (gstChanged && nextGstin && !editGstVerified) {
      setEditGstError("Verify the GSTIN before saving changed GST details.");
      return;
    }

    const payload = {
      name,
      phone,
      email: email || null,
      whatsapp_consent: Boolean(editForm.whatsapp_consent),
      voice_call_consent: Boolean(editForm.voice_call_consent),
    };

    // Avoid forcing a fresh GST verification when only contact details change.
    // The API requires a recent active verification whenever GST fields are updated.
    if (gstChanged) {
      payload.gstin = nextGstin || null;
      payload.gst_legal_name = nextGstin ? editForm.gst_legal_name || null : null;
      payload.gst_trade_name = nextGstin ? editForm.gst_trade_name || null : null;
      payload.gst_registered_address = nextGstin
        ? editForm.gst_registered_address || null
        : null;
      payload.state_code = nextGstin ? editForm.state_code || null : null;
      payload.state_name = nextGstin ? editForm.state_name || null : null;

      if (nextGstin && (!/^\d{2}$/.test(String(payload.state_code || "")) || !payload.state_name)) {
        setEditGstError("GST state details are missing. Verify the GSTIN again before saving.");
        return;
      }
    }

    setSaving(true);
    setError("");
    setSuccess("");
    try {
      await api.put(`/customers/${selectedCompany.id}`, payload);
      setShowEditForm(false);
      setSuccess("Company profile updated successfully.");
      await loadData();
    } catch (err) {
      setError(
        err.response?.data?.message || err.message || "Unable to update company profile.",
      );
    } finally {
      setSaving(false);
    }
  };

  const closeAddForm = () => {
    setShowAddForm(false);
    setForm(EMPTY_COMPANY_FORM);
    setGstVerification(null);
    setGstError("");
    fromInvoice.finish();
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Companies
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage business customers, invoices and payments.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError("");
              setSuccess("");
              setForm(EMPTY_COMPANY_FORM);
              setGstVerification(null);
              setGstError("");
              setShowAddForm(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition duration-200 hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0"
          >
            <Plus size={16} />
            <span>Add Company</span>
          </button>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between rounded-xl border border-rose-200/80 bg-rose-50/70 p-4 text-sm text-rose-800 shadow-sm backdrop-blur"
        >
          <div className="flex items-center gap-3">
            <AlertCircle size={18} className="shrink-0 text-rose-600" />
            <p className="font-medium">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setError("")}
            className="rounded-lg p-1 text-rose-600 transition hover:bg-rose-100"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-4 text-sm text-emerald-800 shadow-sm backdrop-blur"
        >
          <div className="flex items-center gap-3">
            <FileText size={18} className="shrink-0 text-emerald-600" />
            <p className="font-medium">{success}</p>
          </div>
          <button
            type="button"
            onClick={() => setSuccess("")}
            className="rounded-lg p-1 text-emerald-600 transition hover:bg-emerald-100"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Metric Cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          title="Total Companies"
          value={loading ? "—" : companies.length.toLocaleString("en-IN")}
          icon={Building2}
          description="Registered corporate clients"
          accent="indigo"
        />

        <StatCard
          title="Total Billed"
          value={loading ? "—" : money(totals.billed)}
          icon={FileText}
          description="Invoices billed to date"
          accent="slate"
        />

        <StatCard
          title="Total Received"
          value={loading ? "—" : money(totals.paid)}
          icon={Wallet}
          description="Collected revenue"
          accent="emerald"
        />

        <StatCard
          title="Outstanding"
          value={loading ? "—" : money(totals.outstanding)}
          icon={CircleDollarSign}
          description="Pending collection balance"
          accent="amber"
          badge={totals.outstanding > 0 ? "Pending" : null}
        />
      </div>

      {/* Main Directory Table */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setFilterOutstandingOnly(false)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                !filterOutstandingOnly
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              All Companies ({companies.length})
            </button>
            <button
              onClick={() => setFilterOutstandingOnly(true)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterOutstandingOnly
                  ? "bg-amber-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Has Outstanding (
              {
                companies.filter((c) => Number(c.outstanding_balance) > 0)
                  .length
              }
              )
            </button>
          </div>

          <div className="relative w-full sm:w-72">
            <Search
              size={15}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search name, phone, email..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-100/70"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 text-slate-400">
            <LoaderCircle size={30} className="animate-spin text-indigo-600" />
            <p className="mt-3 text-xs font-medium">Syncing companies...</p>
          </div>
        ) : filteredCompanies.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <Building2 size={24} />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-800">
              {search ? "No matching companies" : "No companies yet"}
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-500">
              {search
                ? "Try searching with a different term."
                : "Add a company account to start managing bills and payments."}
            </p>
            {!search && (
              <button
                type="button"
                onClick={() => setShowAddForm(true)}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                <Plus size={14} /> Add First Company
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/80 text-xs font-bold uppercase tracking-[0.08em] text-slate-500">
                <tr>
                  <th className="py-3.5 pl-6 pr-4">Company</th>
                  <th className="px-4 py-3.5">Contact Details</th>
                  <th className="px-4 py-3.5">Total Billed</th>
                  <th className="px-4 py-3.5">Paid</th>
                  <th className="px-4 py-3.5">Outstanding</th>
                  <th className="py-3.5 pl-4 pr-6 text-right">Quick Action</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {filteredCompanies.map((company) => {
                  const isSelected =
                    Number(selectedCompany?.id) === Number(company.id);
                  const outstanding = Number(company.outstanding_balance) || 0;

                  return (
                    <tr
                      key={company.id}
                      onClick={() => setSelectedCompany(company)}
                      className={`group cursor-pointer transition ${
                        isSelected ? "bg-indigo-50/60" : "hover:bg-slate-50/70"
                      }`}
                    >
                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-slate-100 to-indigo-50 font-bold text-indigo-700 ring-1 ring-inset ring-slate-200/50">
                            {String(company.name || "C")
                              .trim()
                              .charAt(0)
                              .toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 group-hover:text-indigo-600 transition">
                              {company.name}
                            </p>
                            <p className="text-xs text-slate-400">
                              Account #{company.id}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="space-y-0.5 text-xs">
                          <div className="flex items-center gap-1.5 font-medium text-slate-700">
                            <Phone size={12} className="text-slate-400" />
                            {company.phone || "—"}
                          </div>
                          <div className="flex items-center gap-1.5 text-slate-400">
                            <Mail size={12} className="text-slate-400" />
                            {company.email || "—"}
                          </div>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-xs font-medium text-slate-700">
                        {money(company.total_billed)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4 text-xs font-medium text-emerald-700">
                        {money(company.total_paid)}
                      </td>

                      <td className="whitespace-nowrap px-4 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-bold ${
                            outstanding > 0
                              ? "bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20"
                              : "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20"
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              outstanding > 0
                                ? "bg-amber-600"
                                : "bg-emerald-600"
                            }`}
                          />
                          {money(outstanding)}
                        </span>
                      </td>

                      <td className="py-4 pl-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setSelectedCompany(company);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-xs hover:border-indigo-300 hover:text-indigo-600"
                          >
                            <Eye size={13} />
                            <span>Statement</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Selected Company History & Details Drawer */}
      {selectedCompany && (
        <section className="overflow-hidden overflow-hidden rounded-2xl border border-indigo-100/80 bg-white shadow-[0_8px_30px_rgba(79,70,229,0.06)] ring-1 ring-indigo-500/10">
          {/* Header */}
          <div className="flex flex-col justify-between gap-4 border-b border-slate-100 bg-gradient-to-r from-slate-50/70 via-indigo-50/20 to-white p-5 sm:flex-row sm:items-center sm:px-6">
            <div className="flex items-center gap-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-lg font-bold text-white shadow-sm shadow-indigo-600/30">
                {String(selectedCompany.name || "C")
                  .trim()
                  .charAt(0)
                  .toUpperCase()}
              </div>

              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-xl font-bold text-slate-900">
                    {selectedCompany.name}
                  </h2>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                    ID #{selectedCompany.id}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  <span className="flex items-center gap-1">
                    <Phone size={12} className="text-slate-400" />
                    {selectedCompany.phone || "No phone"}
                  </span>
                  <span>•</span>
                  <span className="flex items-center gap-1">
                    <Mail size={12} className="text-slate-400" />
                    {selectedCompany.email || "No email"}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openEditCompany(selectedCompany)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm transition hover:border-indigo-300 hover:text-indigo-700"
              >
                <Pencil size={14} />
                <span>Edit Profile</span>
              </button>

              <button
                type="button"
                onClick={() => setCreatingInvoiceFor(selectedCompany)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700"
              >
                <Plus size={14} />
                <span>Create Invoice</span>
              </button>

              <button
                type="button"
                disabled={Number(selectedCompany.outstanding_balance) <= 0}
                onClick={() => setRecordingPaymentFor(selectedCompany)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Wallet size={14} />
                <span>Record Payment</span>
              </button>

              <button
                type="button"
                onClick={() => setSelectedCompany(null)}
                aria-label="Close details"
                className="rounded-xl border border-slate-200 p-2 text-slate-400 hover:bg-slate-50 hover:text-slate-700"
              >
                <X size={16} />
              </button>
            </div>
          </div>

          {/* Mini KPI banner */}
          <div className="grid grid-cols-1 divide-y divide-slate-100 border-b border-slate-100 bg-slate-50/40 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            <div className="p-4 sm:px-6">
              <p className="text-xs font-medium text-slate-500">Total Billed</p>
              <p className="mt-1 text-lg font-bold text-slate-900">
                {money(selectedCompany.total_billed)}
              </p>
            </div>
            <div className="p-4 sm:px-6">
              <p className="text-xs font-medium text-slate-500">Total Paid</p>
              <p className="mt-1 text-lg font-bold text-emerald-700">
                {money(selectedCompany.total_paid)}
              </p>
            </div>
            <div className="p-4 sm:px-6">
              <p className="text-xs font-medium text-slate-500">
                Remaining Due
              </p>
              <p className="mt-1 text-lg font-bold text-rose-600">
                {money(selectedCompany.outstanding_balance)}
              </p>
            </div>
          </div>

          {/* Company Profile */}
          <div className="border-b border-slate-100 p-4 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Company Profile
                </h3>
                <p className="text-xs text-slate-500">
                  Registered business and GST information.
                </p>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${
                  selectedCompany.gst_verification_status === "VERIFIED"
                    ? "bg-emerald-50 text-emerald-700"
                    : selectedCompany.gstin
                      ? "bg-amber-50 text-amber-700"
                      : "bg-slate-100 text-slate-600"
                }`}
              >
                {selectedCompany.gst_verification_status === "VERIFIED" ? (
                  <BadgeCheck size={12} />
                ) : (
                  <ShieldCheck size={12} />
                )}
                {selectedCompany.gst_verification_status ||
                  (selectedCompany.gstin ? "STATUS UNAVAILABLE" : "GST NOT ADDED")}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                  Contact Information
                </h4>
                <div className="space-y-3">
                  <ProfileField label="Company Name" value={selectedCompany.name} />
                  <ProfileField label="Phone Number" value={selectedCompany.phone} />
                  <ProfileField label="Email Address" value={selectedCompany.email} />
                  <ProfileField
                    label="WhatsApp Reminders"
                    value={
                      selectedCompany.whatsapp_consent === true ||
                      selectedCompany.whatsapp_consent === 1 ||
                      selectedCompany.whatsapp_consent === "1"
                        ? "Enabled"
                        : "Disabled"
                    }
                  />
                </div>
              </div>

              <div className="rounded-xl border border-indigo-100 bg-indigo-50/30 p-4">
                <h4 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                  GST Registration Details
                </h4>
                <div className="space-y-3">
                  <ProfileField
                    label="GSTIN"
                    value={selectedCompany.gstin}
                    mono
                  />
                  <ProfileField
                    label="Legal Name"
                    value={
                      selectedCompany.gst_legal_name ||
                      selectedCompany.legal_name
                    }
                  />
                  <ProfileField
                    label="Trade Name"
                    value={
                      selectedCompany.gst_trade_name ||
                      selectedCompany.trade_name
                    }
                  />
                  <ProfileField
                    label="Registered Address"
                    value={
                      selectedCompany.gst_registered_address ||
                      selectedCompany.address
                    }
                  />
                  {selectedCompany.billing_address && (
                    <ProfileField
                      label="Billing Address"
                      value={selectedCompany.billing_address}
                    />
                  )}
                  <ProfileField
                    label="State / State Code"
                    value={
                      selectedCompany.state_name || selectedCompany.state_code
                        ? `${selectedCompany.state_name || "State not available"}${
                            selectedCompany.state_code
                              ? ` (${selectedCompany.state_code})`
                              : ""
                          }`
                        : null
                    }
                  />
                </div>
                {selectedCompany.gstin && (
                  <div className="mt-4 border-t border-indigo-100 pt-3">
                    <p className="text-xs text-slate-400">
                      Verification status
                    </p>
                    <p
                      className={`mt-1 text-xs font-bold ${
                        selectedCompany.gst_verification_status === "VERIFIED"
                          ? "text-emerald-700"
                          : "text-amber-700"
                      }`}
                    >
                      {selectedCompany.gst_verification_status ||
                        "Verification status unavailable"}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Invoices sub-table */}
          <div className="p-4 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Billing History
                </h3>
                <p className="text-xs text-slate-500">
                  All past bills linked to this corporate account.
                </p>
              </div>
              <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
                {companyInvoices.length} invoices
              </span>
            </div>

            {companyInvoices.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 py-12 text-center">
                <Receipt size={32} className="text-slate-300" />
                <p className="mt-2 text-xs font-semibold text-slate-700">
                  No invoices generated yet
                </p>
                <p className="mt-0.5 text-xs text-slate-400">
                  Create an invoice to start billing this company.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full min-w-[700px] text-left text-xs">
                  <thead className="bg-slate-50/80 font-semibold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Invoice</th>
                      <th className="px-4 py-3">Service Description</th>
                      <th className="px-4 py-3">Issued Date</th>
                      <th className="px-4 py-3">Due Date</th>
                      <th className="px-4 py-3">Amount</th>
                      <th className="px-4 py-3">Paid</th>
                      <th className="px-4 py-3">Balance</th>
                      <th className="px-4 py-3 text-right">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {companyInvoices.map((invoice) => (
                      <tr key={invoice.id} className="hover:bg-slate-50/60">
                        <td className="px-4 py-3.5 font-bold text-indigo-700">
                          {invoice.invoice_number || `#${invoice.id}`}
                        </td>
                        <td className="max-w-[220px] truncate px-4 py-3.5 font-medium text-slate-700">
                          {invoice.service_descriptions || "General services"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                          <span className="inline-flex items-center gap-1.5">
                            <CalendarDays
                              size={12}
                              className="text-slate-400"
                            />
                            {formatDate(invoice.invoice_date)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                          {formatDate(invoice.due_date)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-slate-800">
                          {money(invoice.total_amount)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-semibold text-emerald-700">
                          {money(invoice.total_paid)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 font-bold text-rose-600">
                          {money(getOutstanding(invoice))}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <StatusBadge status={getStatus(invoice)} />
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex min-w-[330px] items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => viewInvoiceDetails(invoice)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              title="View full invoice details"
                            >
                              <Eye size={13} /> View
                            </button>
                            <button
                              type="button"
                              onClick={() => setSending({ invoice, action: "download" })}
                              disabled={invoiceDownloadingId !== null || invoiceSharingId !== null}
                              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50"
                              title="Download invoice PDF"
                            >
                              {invoiceDownloadingId === invoice.id ? (
                                <LoaderCircle size={13} className="animate-spin" />
                              ) : (
                                <Download size={13} />
                              )}
                              Download
                            </button>
                            <button
                              type="button"
                              onClick={() => setSending({ invoice, action: "share" })}
                              disabled={invoiceDownloadingId !== null || invoiceSharingId !== null}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                              title="Share invoice PDF"
                            >
                              {invoiceSharingId === invoice.id ? (
                                <LoaderCircle size={13} className="animate-spin" />
                              ) : (
                                <Share2 size={13} />
                              )}
                              Share
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Invoice Full Details Modal */}
      {(selectedInvoice || invoiceDetailLoading || invoiceDetailError) && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-slate-950/50 p-4 backdrop-blur-sm">
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="company-invoice-detail-title"
            className="my-auto max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-2xl bg-white shadow-2xl"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white/95 px-6 py-4 backdrop-blur">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
                  <ReceiptText size={19} />
                </div>
                <div>
                  <h2 id="company-invoice-detail-title" className="text-base font-bold text-slate-900">
                    {selectedInvoice?.invoice_number || "Invoice Details"}
                  </h2>
                  <p className="text-xs text-slate-500">Full invoice, tax and payment details</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedInvoice(null);
                  setInvoiceDetailError("");
                }}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close invoice details"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-6 p-5 sm:p-6">
              {invoiceDetailLoading ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500">
                  <LoaderCircle size={28} className="animate-spin text-indigo-600" />
                  <p className="mt-3 text-sm">Loading invoice details...</p>
                </div>
              ) : invoiceDetailError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
                  {invoiceDetailError}
                </div>
              ) : selectedInvoice ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-slate-50 p-4">
                    <div className="flex flex-wrap gap-6 text-xs">
                      <div>
                        <span className="block text-slate-400">Issued Date</span>
                        <span className="mt-0.5 block font-semibold text-slate-800">{formatDate(selectedInvoice.invoice_date)}</span>
                      </div>
                      <div>
                        <span className="block text-slate-400">Due Date</span>
                        <span className="mt-0.5 block font-semibold text-slate-800">{formatDate(selectedInvoice.due_date)}</span>
                      </div>
                      <div>
                        <span className="block text-slate-400">Invoice Type</span>
                        <span className="mt-0.5 block font-semibold text-slate-800">{String(selectedInvoice.invoice_type || "—").replaceAll("_", " ")}</span>
                      </div>
                    </div>
                    <StatusBadge status={getStatus(selectedInvoice)} />
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="rounded-2xl border border-slate-200 p-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-400">From</p>
                      <h3 className="mt-2 font-bold text-slate-900">
                        {selectedInvoice.supplier_trade_name || selectedInvoice.supplier_legal_name || "—"}
                      </h3>
                      {selectedInvoice.supplier_gstin && <p className="mt-1 text-xs text-slate-600">GSTIN: {selectedInvoice.supplier_gstin}</p>}
                      <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-500">
                        {selectedInvoice.supplier_registered_address || "Address not available"}
                      </p>
                    </div>
                    <div className="rounded-2xl border border-slate-200 p-4">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-400">Bill To</p>
                      <h3 className="mt-2 font-bold text-slate-900">
                        {selectedInvoice.recipient_trade_name || selectedInvoice.customer_name || selectedCompany?.name || "—"}
                      </h3>
                      {selectedInvoice.customer_phone && <p className="mt-1 text-xs text-slate-600">{selectedInvoice.customer_phone}</p>}
                      {selectedInvoice.recipient_gstin && <p className="mt-1 text-xs text-slate-600">GSTIN: {selectedInvoice.recipient_gstin}</p>}
                      <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-500">
                        {selectedInvoice.recipient_registered_address || "Address not available"}
                      </p>
                      <InvoicePlaces invoice={selectedInvoice} />
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full min-w-[650px] text-left text-xs">
                      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Description</th>
                          <th className="px-3 py-3">HSN/SAC</th>
                          <th className="px-3 py-3 text-right">Qty</th>
                          <th className="px-3 py-3 text-right">Rate</th>
                          <th className="px-3 py-3 text-right">GST</th>
                          <th className="px-4 py-3 text-right">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(selectedInvoice.items || []).map((item) => (
                          <tr key={item.id}>
                            <td className="px-4 py-3 font-medium text-slate-900">{item.description}</td>
                            <td className="px-3 py-3 text-slate-500">{item.hsn_sac_code || "—"}</td>
                            <td className="px-3 py-3 text-right">{item.quantity}</td>
                            <td className="px-3 py-3 text-right">{money(item.unit_price)}</td>
                            <td className="px-3 py-3 text-right">{Number(item.tax_rate || 0)}%</td>
                            <td className="px-4 py-3 text-right font-semibold">{money(item.line_total)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2 rounded-2xl bg-slate-50 p-4 text-xs">
                      <p className="font-semibold text-slate-700">Payment Summary</p>
                      <div className="flex justify-between text-slate-500">
                        <span>Total Paid</span><strong className="text-emerald-700">{money(selectedInvoice.total_paid)}</strong>
                      </div>
                      <div className="flex justify-between border-t border-slate-200 pt-2 text-slate-800">
                        <span className="font-semibold">Balance Due</span><strong className="text-rose-600">{money(selectedInvoice.outstanding_balance)}</strong>
                      </div>
                    </div>
                    <div className="space-y-2 rounded-2xl bg-slate-50 p-4 text-xs">
                      <div className="flex justify-between text-slate-500"><span>Subtotal</span><span>{money(selectedInvoice.subtotal_amount)}</span></div>
                      {Number(selectedInvoice.discount_amount) > 0 && (
                        <div className="flex justify-between text-slate-500"><span>Discount</span><span>{money(selectedInvoice.discount_amount)}</span></div>
                      )}
                      {Number(selectedInvoice.cgst_total) > 0 && <div className="flex justify-between text-slate-500"><span>CGST</span><span>{money(selectedInvoice.cgst_total)}</span></div>}
                      {Number(selectedInvoice.sgst_total) > 0 && <div className="flex justify-between text-slate-500"><span>SGST</span><span>{money(selectedInvoice.sgst_total)}</span></div>}
                      {Number(selectedInvoice.igst_total) > 0 && <div className="flex justify-between text-slate-500"><span>IGST</span><span>{money(selectedInvoice.igst_total)}</span></div>}
                      <div className="flex justify-between border-t border-slate-200 pt-2 text-sm font-bold text-slate-900"><span>Grand Total</span><span className="text-indigo-600">{money(selectedInvoice.total_amount)}</span></div>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                    <button
                      type="button"
                      onClick={() =>
                        setSending({
                          invoice: selectedInvoice,
                          action: "download",
                        })
                      }
                      disabled={invoiceDownloadingId !== null || invoiceSharingId !== null}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {invoiceDownloadingId === selectedInvoice.id ? <LoaderCircle size={14} className="animate-spin" /> : <Download size={14} />}
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSending({ invoice: selectedInvoice, action: "share" })
                      }
                      disabled={invoiceSharingId !== null || invoiceDownloadingId !== null}
                      className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {invoiceSharingId === selectedInvoice.id ? <LoaderCircle size={14} className="animate-spin" /> : <Share2 size={14} />}
                      Share
                    </button>
                  </div>
                </>
              ) : null}
            </div>
          </section>
        </div>
      )}

      {sending && (
        <SendOptions
          invoice={sending.invoice}
          action={sending.action}
          onClose={() => setSending(null)}
          onConfirm={(showPending) => {
            const run =
              sending.action === "download"
                ? downloadInvoicePdf
                : shareInvoiceOnWhatsApp;

            setSending(null);
            run(sending.invoice, showPending);
          }}
        />
      )}

      {/* Edit Company Modal */}
      {showEditForm && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-slate-900/50 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving && !editGstVerifying) {
              setShowEditForm(false);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-company-title"
            className="my-6 max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-100 bg-white p-5">
              <div>
                <h2 id="edit-company-title" className="font-bold text-slate-900">
                  Edit Company Profile
                </h2>
                <p className="text-xs text-slate-500">
                  Update contact information and verified GST registration details.
                </p>
              </div>
              <button
                type="button"
                disabled={saving || editGstVerifying}
                onClick={() => setShowEditForm(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleUpdateCompany} className="space-y-5 p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <FormField label="Company Name *">
                  <input required maxLength={150} value={editForm.name}
                    onChange={(e) => setEditForm((cur) => ({ ...cur, name: e.target.value }))}
                    className={editInputClass} />
                </FormField>
                <FormField label="Phone Number *">
                  <input required type="tel" maxLength={30} value={editForm.phone}
                    onChange={(e) => setEditForm((cur) => ({ ...cur, phone: e.target.value }))}
                    className={editInputClass} />
                </FormField>
                <FormField label="Email Address">
                  <input type="email" maxLength={254} value={editForm.email}
                    onChange={(e) => setEditForm((cur) => ({ ...cur, email: e.target.value }))}
                    className={editInputClass} />
                </FormField>
              </div>

              <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/30 p-4">
                <div>
                  <h3 className="text-xs font-bold text-slate-800">GST Registration</h3>
                  <p className="mt-1 text-xs text-slate-500">
                    If you change the GSTIN, verify it again to retrieve the registered details.
                  </p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input maxLength={15} value={editForm.gstin}
                    onChange={(e) => {
                      const gstin = e.target.value.toUpperCase().replace(/\s/g, "").slice(0, 15);
                      setEditForm((cur) => ({
                        ...cur, gstin,
                        gst_legal_name: gstin === String(selectedCompany?.gstin || "").toUpperCase() ? cur.gst_legal_name : "",
                        gst_trade_name: gstin === String(selectedCompany?.gstin || "").toUpperCase() ? cur.gst_trade_name : "",
                        gst_registered_address: gstin === String(selectedCompany?.gstin || "").toUpperCase() ? cur.gst_registered_address : "",
                        state_code: gstin === String(selectedCompany?.gstin || "").toUpperCase() ? cur.state_code : "",
                        state_name: gstin === String(selectedCompany?.gstin || "").toUpperCase() ? cur.state_name : "",
                      }));
                      setEditGstVerified(false);
                      setEditGstError("");
                    }}
                    placeholder="15-character GSTIN"
                    className={`${editInputClass} min-w-0 flex-1 font-mono uppercase`} />
                  <button type="button" onClick={handleVerifyEditGst}
                    disabled={saving || editGstVerifying || !GSTIN_REGEX.test(String(editForm.gstin || "").trim())}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50">
                    {editGstVerifying ? <LoaderCircle size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                    {editGstVerifying ? "Verifying..." : "Verify GSTIN"}
                  </button>
                </div>
                {editGstVerified && (
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <BadgeCheck size={14} /> Active GSTIN verified. Details will be updated when you save.
                  </p>
                )}
                {editGstError && <p role="alert" className="text-xs font-medium text-rose-700">{editGstError}</p>}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <FormField label="GST Legal Name">
                    <input readOnly value={editForm.gst_legal_name} className={`${editInputClass} bg-slate-100`} />
                  </FormField>
                  <FormField label="Trade Name">
                    <input readOnly value={editForm.gst_trade_name} className={`${editInputClass} bg-slate-100`} />
                  </FormField>
                  <div className="sm:col-span-2">
                    <FormField label="Registered Address">
                      <textarea readOnly rows={3} value={editForm.gst_registered_address}
                        className={`${editInputClass} resize-y bg-slate-100`} />
                    </FormField>
                  </div>
                  <FormField label="GST State">
                    <input readOnly value={editForm.state_name} className={`${editInputClass} bg-slate-100`} />
                  </FormField>
                  <FormField label="GST State Code">
                    <input readOnly value={editForm.state_code} className={`${editInputClass} bg-slate-100`} />
                  </FormField>
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200 p-3">
                <span className="text-xs font-semibold text-slate-700">Allow WhatsApp reminders</span>
                <input type="checkbox" checked={Boolean(editForm.whatsapp_consent)}
                  onChange={(e) => setEditForm((cur) => ({ ...cur, whatsapp_consent: e.target.checked }))}
                  className="h-4 w-4 rounded accent-indigo-600" />
              </label>

              <div className="flex gap-2 border-t border-slate-100 pt-4">
                <button type="button" disabled={saving || editGstVerifying}
                  onClick={() => setShowEditForm(false)}
                  className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50">
                  Cancel
                </button>
                <button type="submit" disabled={saving || editGstVerifying}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-60">
                  {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Save size={14} />}
                  {saving ? "Saving..." : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Company Modal */}
      {showAddForm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/40 p-4 backdrop-blur-xs"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving && !gstVerifying) {
              closeAddForm();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-company-title"
            className="w-full max-w-md rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/10"
          >
            <div className="flex items-center justify-between border-b border-slate-100 p-5">
              <div>
                <h2 id="add-company-title" className="font-bold text-slate-900">
                  Register Company
                </h2>
                <p className="text-xs text-slate-500">
                  Add a new company profile for invoicing
                </p>
              </div>

              <button
                type="button"
                disabled={saving || gstVerifying}
                onClick={closeAddForm}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 disabled:opacity-50"
              >
                <X size={17} />
              </button>
            </div>

            <form onSubmit={handleAddCompany} className="space-y-4 p-5">
              <PlanLimit limit="customers" />

              <div>
                <label
                  htmlFor="company-name"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Registered Company Name *
                </label>
                <input
                  id="company-name"
                  required
                  maxLength={150}
                  value={form.name}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, name: e.target.value }))
                  }
                  placeholder="e.g. Forays Group Pvt Ltd"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-50"
                />
              </div>

              <div>
                <label
                  htmlFor="company-phone"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Contact Number *
                </label>
                <input
                  id="company-phone"
                  required
                  type="tel"
                  maxLength={30}
                  value={form.phone}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, phone: e.target.value }))
                  }
                  placeholder="+91 98765 43210"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-50"
                />
              </div>

              <div>
                <label
                  htmlFor="company-email"
                  className="mb-1 block text-xs font-bold text-slate-700"
                >
                  Accounts Email{" "}
                  <span className="font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  id="company-email"
                  type="email"
                  maxLength={254}
                  value={form.email}
                  onChange={(e) =>
                    setForm((cur) => ({ ...cur, email: e.target.value }))
                  }
                  placeholder="accounts@company.com"
                  className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-50"
                />
              </div>

              <div className="space-y-3 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold text-slate-800">
                      GST Registration
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Verify the company GSTIN to retrieve its registered details.
                    </p>
                  </div>
                  {gstVerification?.status === "VERIFIED" &&
                    gstVerification?.isActive &&
                    !gstVerification?.isTest && (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-700">
                        <BadgeCheck size={12} /> Verified
                      </span>
                    )}
                </div>

                <div>
                  <label
                    htmlFor="company-gstin"
                    className="mb-1 block text-xs font-bold text-slate-700"
                  >
                    GSTIN *
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="company-gstin"
                      required
                      disabled={gstVerifying || saving}
                      maxLength={15}
                      autoCapitalize="characters"
                      value={form.gstin}
                      onChange={(event) => {
                        const gstin = event.target.value
                          .toUpperCase()
                          .replace(/\s/g, "")
                          .slice(0, 15);

                        setForm((current) => ({
                          ...current,
                          name:
                            current.name === current.gst_legal_name
                              ? ""
                              : current.name,
                          gstin,
                          gst_legal_name: "",
                          gst_trade_name: "",
                          gst_registered_address: "",
                          state_code: "",
                          state_name: "",
                        }));
                        setGstVerification(null);
                        setGstError("");
                      }}
                      placeholder="15-character GSTIN"
                      className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-50"
                    />
                    <button
                      type="button"
                      onClick={handleVerifyGst}
                      disabled={
                        gstVerifying ||
                        saving ||
                        !GSTIN_REGEX.test(String(form.gstin || "").trim())
                      }
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-indigo-600 px-3 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {gstVerifying ? (
                        <LoaderCircle size={13} className="animate-spin" />
                      ) : (
                        <ShieldCheck size={13} />
                      )}
                      {gstVerifying ? "Verifying" : "Verify"}
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    GSTIN verification is required before registering a company.
                  </p>
                </div>

                {gstVerification?.status === "VERIFIED" &&
                  gstVerification?.isActive &&
                  !gstVerification?.isTest && (
                    <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-800">
                      <BadgeCheck size={14} className="mt-0.5 shrink-0" />
                      <div>
                        <p className="font-bold">GSTIN verified successfully</p>
                        <p className="mt-0.5">
                          Active registration confirmed through{" "}
                          {gstVerification.provider || "GST verification provider"}.
                        </p>
                      </div>
                    </div>
                  )}

                {gstError && (
                  <p role="alert" className="text-xs font-medium text-rose-700">
                    {gstError}
                  </p>
                )}

                {form.gst_legal_name && (
                  <div className="space-y-2 border-t border-indigo-100 pt-3">
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-slate-600">
                        GST Legal Name
                      </label>
                      <input
                        value={form.gst_legal_name}
                        readOnly
                        className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700"
                      />
                    </div>
                    {form.gst_trade_name && (
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Trade Name
                        </label>
                        <input
                          value={form.gst_trade_name}
                          readOnly
                          className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700"
                        />
                      </div>
                    )}
                    {form.gst_registered_address && (
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">
                          Registered Address
                        </label>
                        <textarea
                          value={form.gst_registered_address}
                          readOnly
                          rows={2}
                          className="w-full resize-none rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700"
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">GST State</label>
                        <input value={form.state_name} readOnly className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700" />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-slate-600">State Code</label>
                        <input value={form.state_code} readOnly className="w-full rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs text-slate-700" />
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-start justify-between rounded-xl border border-slate-200/80 p-3 hover:bg-slate-50/50 transition">
                <div className="pr-3">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-slate-800">
                    <MessageCircle size={14} className="text-emerald-600" />
                    WhatsApp Reminders
                  </span>
                  <span className="mt-0.5 block text-xs leading-4 text-slate-500">
                    Send invoice receipts and payment reminders via WhatsApp.
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={form.whatsapp_consent}
                  onChange={(e) =>
                    setForm((cur) => ({
                      ...cur,
                      whatsapp_consent: e.target.checked,
                    }))
                  }
                  className="mt-1 h-4 w-4 rounded accent-indigo-600"
                />
              </label>

              <div className="flex gap-2 pt-4">
                <button
                  type="button"
                  disabled={saving || gstVerifying}
                  onClick={closeAddForm}
                  className="flex-1 rounded-xl border border-slate-200 py-2.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={
                    saving ||
                    gstVerifying ||
                    gstVerification?.status !== "VERIFIED" ||
                    gstVerification?.isActive !== true ||
                    gstVerification?.isTest === true
                  }
                  className="flex-1 rounded-xl bg-indigo-600 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {saving && (
                    <LoaderCircle size={14} className="animate-spin" />
                  )}
                  {saving ? "Saving..." : "Save Company"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invoices Dialog */}
      {creatingInvoiceFor && (
        <Invoices
          key={String(creatingInvoiceFor.id)}
          embedded
          initialCustomerId={String(creatingInvoiceFor.id)}
          onClose={() => setCreatingInvoiceFor(null)}
          onInvoiceCreated={async () => {
            setCreatingInvoiceFor(null);
            await loadData();
          }}
        />
      )}

      {/* Payments Dialog */}
      {recordingPaymentFor && (
        <Payments
          key={String(recordingPaymentFor.id)}
          embedded
          initialCustomerId={String(recordingPaymentFor.id)}
          onClose={() => setRecordingPaymentFor(null)}
          onPaymentRecorded={async () => {
            setRecordingPaymentFor(null);
            await loadData();
          }}
        />
      )}
    </div>
  );
}

const editInputClass =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-50";

function FormField({ label, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-xs font-bold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function ProfileField({ label, value, mono = false }) {
  const displayValue =
    value === null || value === undefined || String(value).trim() === ""
      ? "Not provided"
      : String(value);

  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p
        className={`mt-1 break-words text-xs font-semibold text-slate-800 ${
          mono ? "font-mono tracking-wide" : ""
        }`}
      >
        {displayValue}
      </p>
    </div>
  );
}

function StatCard({ title, value, icon: Icon, description, accent, badge }) {
  const accentClasses =
    {
      indigo: "bg-indigo-50 text-indigo-600 border-indigo-100",
      amber: "bg-amber-50 text-amber-600 border-amber-100",
      emerald: "bg-emerald-50 text-emerald-600 border-emerald-100",
      slate: "bg-slate-50 text-slate-600 border-slate-100",
    }[accent] || "bg-indigo-50 text-indigo-600 border-indigo-100";

  return (
    <div className="relative rounded-2xl border border-slate-200/70 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
          {title}
        </span>
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-xl border ${accentClasses}`}
        >
          <Icon size={17} />
        </div>
      </div>
      <div className="mt-3 flex items-baseline gap-2">
        <p className="text-2xl font-black tracking-tight text-slate-900">
          {value}
        </p>
        {badge && (
          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-xs font-bold text-amber-800">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}

function StatusBadge({ status }) {
  const normalized = String(status || "UNPAID").toUpperCase();

  const styles = {
    PAID: "bg-emerald-50 text-emerald-700 ring-emerald-600/20",
    PARTIAL: "bg-amber-50 text-amber-700 ring-amber-600/20",
    UNPAID: "bg-rose-50 text-rose-700 ring-rose-600/20",
    OVERDUE: "bg-rose-50 text-rose-700 ring-rose-600/20",
    CANCELLED: "bg-slate-100 text-slate-600 ring-slate-500/20",
  };

  const dotColors = {
    PAID: "bg-emerald-600",
    PARTIAL: "bg-amber-600",
    UNPAID: "bg-rose-600",
    OVERDUE: "bg-rose-600",
    CANCELLED: "bg-slate-400",
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-bold ring-1 ring-inset ${
        styles[normalized] || "bg-slate-100 text-slate-600 ring-slate-500/20"
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          dotColors[normalized] || "bg-slate-400"
        }`}
      />
      {normalized.replaceAll("_", " ")}
    </span>
  );
}
