import { useCallback, useEffect, useMemo, useState } from "react";

import api from "../services/api";
import { useAddFromInvoice } from "../lib/invoiceDraft";
import { usePaged } from "../lib/usePaged";
import { formatMoney as formatExactMoney } from "../lib/shop";
import { Pagination } from "../components/ui";
import { PlanLimit } from "../components/PlanUsage";
import PendingBills from "../components/PendingBills";

import {
  Users,
  UserPlus,
  Search,
  Phone,
  Mail,
  Wallet,
  TrendingUp,
  RefreshCw,
  X,
  Building2,
  FileText,
  MapPin,
  Bell,
  CheckCircle2,
  AlertCircle,
  LoaderCircle,
  MessageCircle,
  Pencil,
  Trash2,
  ChevronRight,
  ShieldCheck,
} from "lucide-react";

// const API_BASE_URL =

//   import.meta.env.VITE_API_BASE_URL || "http\://localhost:5000/api";

const INDIAN_STATES = [
  { name: "Andhra Pradesh", code: "37" },
  { name: "Arunachal Pradesh", code: "12" },
  { name: "Assam", code: "18" },
  { name: "Bihar", code: "10" },
  { name: "Chhattisgarh", code: "22" },
  { name: "Goa", code: "30" },
  { name: "Gujarat", code: "24" },
  { name: "Haryana", code: "06" },
  { name: "Himachal Pradesh", code: "02" },
  { name: "Jharkhand", code: "20" },
  { name: "Karnataka", code: "29" },
  { name: "Kerala", code: "32" },
  { name: "Madhya Pradesh", code: "23" },
  { name: "Maharashtra", code: "27" },
  { name: "Manipur", code: "14" },
  { name: "Meghalaya", code: "17" },
  { name: "Mizoram", code: "15" },
  { name: "Nagaland", code: "13" },
  { name: "Odisha", code: "21" },
  { name: "Punjab", code: "03" },
  { name: "Rajasthan", code: "08" },
  { name: "Sikkim", code: "11" },
  { name: "Tamil Nadu", code: "33" },
  { name: "Telangana", code: "36" },
  { name: "Tripura", code: "16" },
  { name: "Uttar Pradesh", code: "09" },
  { name: "Uttarakhand", code: "05" },
  { name: "West Bengal", code: "19" },
  { name: "Andaman and Nicobar Islands", code: "35" },
  { name: "Chandigarh", code: "04" },
  { name: "Dadra and Nagar Haveli and Daman and Diu", code: "26" },
  { name: "Delhi", code: "07" },
  { name: "Jammu and Kashmir", code: "01" },
  { name: "Ladakh", code: "38" },
  { name: "Lakshadweep", code: "31" },
  { name: "Puducherry", code: "34" },
];

const currency = new Intl.NumberFormat("en-IN", {
  style: "currency",

  currency: "INR",

  maximumFractionDigits: 0,
});

function formatMoney(value) {
  return currency.format(Number(value) || 0);
}

function getCustomers(payload) {
  if (Array.isArray(payload)) return payload;

  if (Array.isArray(payload?.customers)) return payload.customers;

  if (Array.isArray(payload?.data)) return payload.data;

  return [];
}

function getErrorMessage(error) {
  return (
    error.response?.data?.message ||
    error.response?.data?.error ||
    error.message ||
    "Something went wrong. Please try again."
  );
}

export default function Customers() {
  const [customers, setCustomers] = useState([]);

  const [search, setSearch] = useState("");

  const [filterOutstandingOnly, setFilterOutstandingOnly] = useState(false);

  const [loading, setLoading] = useState(true);

  const [refreshing, setRefreshing] = useState(false);

  const [pageError, setPageError] = useState("");

  const [modalOpen, setModalOpen] = useState(false);

  const [saving, setSaving] = useState(false);

  const [formError, setFormError] = useState("");

  const [successMessage, setSuccessMessage] = useState("");

  const [detailsOpen, setDetailsOpen] = useState(false);

  const [selectedCustomer, setSelectedCustomer] = useState(null);

  const [editCustomer, setEditCustomer] = useState(null);

  const [deleting, setDeleting] = useState(false);

  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    gstin: "",
    legal_name: "",
    trade_name: "",
    address: "",
    billing_address: "",
    state_code: "",
    state_name: "",
    gst_verification_status: "NOT_VERIFIED",
    whatsapp_consent: false,
    voice_call_consent: false,
  });

  const [gstLookupLoading, setGstLookupLoading] = useState(false);
  const [gstLookupStatus, setGstLookupStatus] = useState(null);

  const fetchCustomers = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    setPageError("");

    try {
      const response = await api.get("/customers");

      setCustomers(getCustomers(response.data));
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setLoading(false);

      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchCustomers();
  }, [fetchCustomers]);

  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLowerCase();

    return customers.filter((customer) => {
      const matchesSearch =
        !term ||
        String(customer.name || "")
          .toLowerCase()

          .includes(term) ||
        String(customer.phone || "")
          .toLowerCase()

          .includes(term) ||
        String(customer.email || "")
          .toLowerCase()

          .includes(term);

      const matchesFilter = filterOutstandingOnly
        ? Number(customer.outstanding_balance) > 0
        : true;

      return matchesSearch && matchesFilter;
    });
  }, [customers, search, filterOutstandingOnly]);

  const paged = usePaged(
    filteredCustomers,
    `${search}|${filterOutstandingOnly}`,
  );

  const outstandingCustomersCount = useMemo(
    () => customers.filter((c) => Number(c.outstanding_balance) > 0).length,

    [customers],
  );

  const totalOutstanding = useMemo(
    () =>
      customers.reduce(
        (acc, c) => acc + Math.max(0, Number(c.outstanding_balance) || 0),

        0,
      ),

    [customers],
  );

  const totalBilled = useMemo(
    () => customers.reduce((acc, c) => acc + (Number(c.total_billed) || 0), 0),

    [customers],
  );

  function updateForm(event) {
    const { name, value, checked, type } = event.target;

    setForm((current) => ({
      ...current,
      // These details belong to the previous GSTIN.
      ...(name === "gstin"
        ? {
            legal_name: "",
            trade_name: "",
            address: "",
            gst_verification_status: "NOT_VERIFIED",
          }
        : {}),
      [name]: type === "checkbox" ? checked : value,
    }));

    if (name === "gstin") setGstLookupStatus(null);
  }

  function openCreateModal() {
    setEditCustomer(null);

    setForm({
      name: "",
      phone: "",
      email: "",
      gstin: "",
      legal_name: "",
      trade_name: "",
      address: "",
    billing_address: "",
    state_code: "",
      state_name: "",
      gst_verification_status: "NOT_VERIFIED",
      whatsapp_consent: false,
      voice_call_consent: false,
    });

    setGstLookupStatus(null);

    setFormError("");

    setModalOpen(true);
  }

  // Opened from an invoice: go back to it after adding the customer.
  const fromInvoice = useAddFromInvoice(openCreateModal);

  function closeModal() {
    setModalOpen(false);
    if (!editCustomer) fromInvoice.finish();
  }

  function openCustomerDetails(customer) {
    setSelectedCustomer(customer);

    setDetailsOpen(true);
  }

  function openEditModal(customer) {
    setEditCustomer(customer);

    setForm({
      name: customer.name || "",

      phone: customer.phone || "",

      email: customer.email || "",
      state_code: customer.state_code || "",
      state_name: customer.state_name || "",

      whatsapp_consent:
        customer.whatsapp_consent === true ||
        customer.whatsapp_consent === 1 ||
        customer.whatsapp_consent === "1",

      voice_call_consent:
        customer.voice_call_consent === true ||
        customer.voice_call_consent === 1 ||
        customer.voice_call_consent === "1",

      gstin: customer.gstin || "",
      legal_name: customer.gst_legal_name || "",
      trade_name: customer.gst_trade_name || "",
      address: customer.gst_registered_address || "",
      billing_address: customer.billing_address || "",
      gst_verification_status:
        customer.gst_verification_status || "NOT_VERIFIED",
    });

    setGstLookupStatus(null);

    setFormError("");

    setDetailsOpen(false);

    setModalOpen(true);
  }

  async function handleDeleteCustomer(customerToDelete) {
    const target = customerToDelete || selectedCustomer;

    if (!target || deleting) return;

    const reason = window.prompt(
      `Enter reason for deleting customer "${target.name}":`,
    );

    if (reason === null) return;

    if (!reason.trim()) {
      alert("A reason is required to delete customer accounts.");

      return;
    }

    setDeleting(true);

    setPageError("");

    setSuccessMessage("");

    try {
      await api.delete(`/customers/${target.id}`, {
        data: { reason: reason.trim() },
      });

      setCustomers((prev) => prev.filter((item) => item.id !== target.id));

      if (detailsOpen && selectedCustomer?.id === target.id) {
        setDetailsOpen(false);

        setSelectedCustomer(null);
      }

      setSuccessMessage(`Customer "${target.name}" was removed.`);

      await fetchCustomers(true);
    } catch (error) {
      setPageError(getErrorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  async function handleVerifyGstin() {
    const gstin = form.gstin.trim().toUpperCase();

    if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) {
      setGstLookupStatus({
        type: "error",
        message: "Please enter a valid 15-character GSTIN.",
      });
      return;
    }

    if (gstLookupLoading) return;

    setGstLookupLoading(true);
    setGstLookupStatus(null);

    try {
      const response = await api.post("/customers/gst-lookup", {
        gstin,
      });

      const result = response.data;
      const data = result?.data;

      if (
        !result?.success ||
        result?.verification_status !== "VERIFIED" ||
        result?.is_test === true ||
        data?.is_test === true
      ) {
        throw new Error(
          result?.message ||
            "GSTIN could not be verified as a live registration.",
        );
      }

      const stateCode = String(data.state_code || "").padStart(2, "0");

      const matchedState = INDIAN_STATES.find(
        (state) => state.code === stateCode,
      );

      const stateName = data.address_details?.state || matchedState?.name || "";

      const street = data.address_details
        ? [
            data.address_details.building_number,
            data.address_details.building_name,
            data.address_details.floor,
            data.address_details.street,
            data.address_details.locality,
            data.address_details.district,
          ]
            .filter(Boolean)
            .join(", ")
        : "";

      // Include the city and PIN code if the address doesn't have them.
      const address = [
        data.address || street,
        data.city || data.address_details?.city,
        data.pincode || data.address_details?.pincode,
      ]
        .filter(Boolean)
        .reduce(
          (text, part) =>
            !text
              ? String(part)
              : text.toLowerCase().includes(String(part).toLowerCase())
                ? text
                : `${text}, ${part}`,
          "",
        );

      setForm((current) => ({
        ...current,
        gstin,
        name: data.legal_name || data.trade_name || current.name,
        legal_name: data.legal_name || "",
        trade_name: data.trade_name || "",
        address,
        state_code: stateCode,
        state_name: stateName,
        gst_verification_status: "VERIFIED",
      }));

      setGstLookupStatus({
        type: "success",
        message: `GSTIN verified successfully. Registration status: ${data.status || result.registration_status}.`,
      });
    } catch (error) {
      setForm((current) => ({
        ...current,
        gst_verification_status: "NOT_VERIFIED",
      }));

      setGstLookupStatus({
        type: "error",
        message: getErrorMessage(error),
      });
    } finally {
      setGstLookupLoading(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();

    setFormError("");

    const name = form.name.trim();

    const phone = form.phone.trim();

    const email = form.email.trim();

    if (!name)
      return setFormError("Please provide customer's legal or trade name.");

    if (!phone) return setFormError("Please enter a phone number.");

    if (!/^[+\d][\d\s()-]{6,19}$/.test(phone)) {
      return setFormError("Invalid phone number format.");
    }

    const gstin = form.gstin.trim().toUpperCase();
    const gstChanged =
      !editCustomer ||
      gstin !== (editCustomer.gstin || "") ||
      form.legal_name !== (editCustomer.gst_legal_name || "") ||
      form.trade_name !== (editCustomer.gst_trade_name || "") ||
      form.address !== (editCustomer.gst_registered_address || "") ||
      gstLookupStatus?.type === "success";

    const payload = {
      name,
      phone,
      email: email || null,

      // Balnex only saves these with a GSTIN.
      ...(gstChanged
        ? {
            gstin: gstin || null,
            gst_legal_name: (gstin && form.legal_name) || null,
            gst_trade_name: (gstin && form.trade_name) || null,
            gst_registered_address: (gstin && form.address) || null,
          }
        : {}),

      // Only send this if it changed, so an older screen can't replace it.
      ...(form.billing_address !== (editCustomer?.billing_address || "")
        ? { billing_address: form.billing_address.trim() || null }
        : {}),

      state_code: form.state_code || null,
      state_name: form.state_name || null,

      whatsapp_consent: form.whatsapp_consent,
      voice_call_consent: form.voice_call_consent,
    };

    setSaving(true);

    try {
      if (editCustomer) {
        await api.put(`/customers/${editCustomer.id}`, payload);

        setSuccessMessage("Customer profile updated.");
      } else {
        const response = await api.post("/customers", payload);

        if (fromInvoice.finish(response.data?.data?.id)) return;

        setSuccessMessage("Customer onboarded successfully.");
      }

      setModalOpen(false);

      await fetchCustomers(true);
    } catch (error) {
      setFormError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const showBillingAddress =
    !form.gstin.trim() ||
    Boolean(editCustomer?.billing_address || form.billing_address);

  return (
    <div className="space-y-6">
      {/* Header section */}

      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Customers
          </h1>

          <p className="mt-1 text-sm text-slate-500">
            Manage customer details and message consent.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fetchCustomers(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />

            <span>Sync</span>
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-md shadow-indigo-600/20 transition duration-200 hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0"
          >
            <UserPlus size={16} />

            <span>Add Customer</span>
          </button>
        </div>
      </div>

      {/* Global alert feedback */}

      {successMessage && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-4 text-sm text-emerald-800 shadow-sm backdrop-blur">
          <div className="flex items-center gap-3">
            <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />

            <p className="font-medium">{successMessage}</p>
          </div>

          <button
            type="button"
            onClick={() => setSuccessMessage("")}
            className="rounded-lg p-1 text-emerald-600 transition hover:bg-emerald-100"
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* Metric Cards */}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard
          icon={Users}
          label="Total Database"
          value={loading ? "—" : customers.length.toLocaleString("en-IN")}
          subtext="Active customer profiles registered"
          accent="indigo"
        />

        <StatCard
          icon={Wallet}
          label="Pending Receivables"
          value={loading ? "—" : formatMoney(totalOutstanding)}
          subtext={`${outstandingCustomersCount} clients with active debt balance`}
          accent="amber"
          badge={outstandingCustomersCount > 0 ? "Requires Action" : null}
        />

        <StatCard
          icon={TrendingUp}
          label="Cumulative Invoiced"
          value={loading ? "—" : formatMoney(totalBilled)}
          subtext="Net value of issued invoices"
          accent="emerald"
        />
      </div>

      {/* Main Table Card */}

      <div className="overflow-hidden rounded-2xl border border-slate-200/70 bg-white shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
        {/* Table controls bar */}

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
              All Clients ({customers.length})
            </button>

            <button
              onClick={() => setFilterOutstandingOnly(true)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterOutstandingOnly
                  ? "bg-amber-600 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              Has Outstanding ({outstandingCustomersCount})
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
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, email..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-100/70"
            />
          </div>
        </div>

        {/* Dynamic States */}

        {pageError && (
          <div className="m-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
            <div className="flex items-center gap-2 font-semibold">
              <AlertCircle size={17} /> Failed to sync database
            </div>

            <p className="mt-1 text-xs opacity-90">{pageError}</p>
          </div>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <LoaderCircle size={32} className="animate-spin text-indigo-600" />

            <p className="mt-3 text-xs font-medium tracking-wide">
              Syncing records...
            </p>
          </div>
        ) : filteredCustomers.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <Search size={22} />
            </div>

            <p className="mt-3 text-sm font-semibold text-slate-800">
              No customers found
            </p>

            <p className="mt-1 text-xs text-slate-500 max-w-xs">
              {search
                ? "No client profiles match your current search terms."
                : "Your customer directory is empty. Add your first customer."}
            </p>
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-left text-sm">
              <thead className="bg-slate-50/60 text-xs font-semibold uppercase tracking-wider text-slate-500 border-b border-slate-100">
                <tr>
                  <th className="py-3.5 pl-6 pr-4">Customer</th>

                  <th className="px-4 py-3.5">Contact</th>

                  <th className="px-4 py-3.5">Billed</th>

                  <th className="px-4 py-3.5">Outstanding</th>

                  <th className="px-4 py-3.5">Channels</th>

                  <th className="py-3.5 pl-4 pr-6 text-right">Actions</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {paged.pageItems.map((customer) => {
                  const outstanding = Number(customer.outstanding_balance) || 0;

                  const hasWa =
                    customer.whatsapp_consent === true ||
                    customer.whatsapp_consent === 1 ||
                    customer.whatsapp_consent === "1";

                  const hasCall =
                    customer.voice_call_consent === true ||
                    customer.voice_call_consent === 1 ||
                    customer.voice_call_consent === "1";

                  return (
                    <tr
                      key={customer.id}
                      className="group transition-colors hover:bg-slate-50/60"
                    >
                      {/* Customer info */}

                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-center gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-slate-100 to-indigo-50 font-bold text-indigo-700 ring-1 ring-inset ring-slate-200/50">
                            {String(customer.name || "?")[0].toUpperCase()}
                          </div>

                          <div>
                            <button
                              onClick={() => openCustomerDetails(customer)}
                              className="font-semibold text-slate-900 hover:text-indigo-600 transition"
                            >
                              {customer.name}
                            </button>

                            <div className="text-xs text-slate-400">
                              ID: #{customer.id}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Contact details */}

                      <td className="px-4 py-4">
                        <div className="space-y-0.5 text-xs">
                          <div className="flex items-center gap-1.5 text-slate-700 font-medium">
                            <Phone size={12} className="text-slate-400" />

                            {customer.phone || (
                              <span className="font-semibold text-amber-700">
                                Phone needed
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 text-slate-400">
                            <Mail size={12} className="text-slate-400" />

                            {customer.email || "—"}
                          </div>
                        </div>
                      </td>

                      {/* Financials */}

                      <td className="px-4 py-4 text-xs font-medium text-slate-700">
                        {formatMoney(customer.total_billed)}
                      </td>

                      <td className="px-4 py-4">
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

                          {formatMoney(outstanding)}
                        </span>
                      </td>

                      {/* Consents */}

                      <td className="px-4 py-4">
                        <div className="flex items-center gap-1.5">
                          <span
                            title={
                              hasWa ? "WhatsApp Enabled" : "No WhatsApp Consent"
                            }
                            className={`flex h-6 w-6 items-center justify-center rounded-md ${
                              hasWa
                                ? "bg-emerald-50 text-emerald-600 ring-1 ring-emerald-600/20"
                                : "bg-slate-100 text-slate-400"
                            }`}
                          >
                            <MessageCircle size={13} />
                          </span>

                          <span
                            title={
                              hasCall
                                ? "AI Voice Enabled"
                                : "No Voice Call Consent"
                            }
                            className={`flex h-6 w-6 items-center justify-center rounded-md ${
                              hasCall
                                ? "bg-indigo-50 text-indigo-600 ring-1 ring-indigo-600/20"
                                : "bg-slate-100 text-slate-400"
                            }`}
                          >
                            <Phone size={13} />
                          </span>
                        </div>
                      </td>

                      {/* Quick Actions */}

                      <td className="py-4 pl-4 pr-6 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openCustomerDetails(customer)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                            title="View details"
                          >
                            <ChevronRight size={16} />
                          </button>

                          <button
                            type="button"
                            onClick={() => openEditModal(customer)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-indigo-50 hover:text-indigo-600"
                            title="Edit"
                          >
                            <Pencil size={15} />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleDeleteCustomer(customer)}
                            className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                            title="Delete"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination paged={paged} label="customers" />
          </>
        )}
      </div>

      {/* Slide-over details drawer */}

      {detailsOpen && selectedCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-sm">
          <div className="absolute inset-0 flex justify-end">
            <div className="flex h-[100dvh] w-full max-w-md flex-col overflow-hidden bg-white shadow-2xl">
              {/* Header */}
              <div className="flex shrink-0 items-center justify-between border-b border-slate-100 px-5 py-4">
                <div>
                  <p className="text-sm font-bold text-slate-900">
                    Customer Profile
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Customer ID: #{selectedCustomer.id}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setDetailsOpen(false)}
                  className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X size={19} />
                </button>
              </div>

              {/* Scrollable content */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {/* Profile */}
                <div className="p-5">
                  <div className="flex items-center gap-4">
                    <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-indigo-600 text-xl font-bold text-white shadow-lg shadow-indigo-600/20">
                      {String(selectedCustomer.name || "?")[0].toUpperCase()}
                    </div>

                    <div className="min-w-0">
                      <h2 className="truncate text-lg font-bold text-slate-900">
                        {selectedCustomer.name}
                      </h2>
                      <p className="mt-1 text-xs text-slate-400">
                        {selectedCustomer.customer_type || "INDIVIDUAL"}
                      </p>
                    </div>
                  </div>

                  {/* Financial summary */}
                  <div className="mt-6 grid grid-cols-2 gap-3">
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <p className="text-xs font-medium text-slate-500">
                        Billed to Date
                      </p>
                      <p className="mt-2 text-base font-bold text-slate-900">
                        {formatMoney(selectedCustomer.total_billed)}
                      </p>
                    </div>

                    <div className="rounded-2xl border border-amber-100 bg-amber-50/70 p-4">
                      <p className="text-xs font-medium text-amber-700">
                        Outstanding
                      </p>
                      <p className="mt-2 text-base font-bold text-amber-700">
                        {formatMoney(selectedCustomer.outstanding_balance)}
                      </p>
                    </div>

                    {Number(selectedCustomer.advance_balance) > 0 && (
                      <div className="col-span-2 rounded-2xl border border-violet-100 bg-violet-50/70 p-4">
                        <p className="text-xs font-medium text-violet-700">
                          Advance, for the next bill
                        </p>
                        <p className="mt-2 text-base font-bold text-violet-700">
                          {formatExactMoney(selectedCustomer.advance_balance)}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                {/* What they still owe, bill by bill */}
                <PendingBills
                  key={selectedCustomer.id}
                  customerId={selectedCustomer.id}
                  outstanding={selectedCustomer.outstanding_balance}
                />

                {/* Contact information */}
                <div className="border-t border-slate-100 px-5 py-5">
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                    Contact Information
                  </h3>

                  <div className="space-y-3">
                    <div className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                      <div className="rounded-lg bg-slate-100 p-2 text-slate-600">
                        <Phone size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-slate-400">
                          Phone Number
                        </p>
                        <p className="break-all text-sm font-semibold text-slate-800">
                          {selectedCustomer.phone || (
                            <span className="text-amber-700">
                              Phone needed. Edit to add one.
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                      <div className="rounded-lg bg-slate-100 p-2 text-slate-600">
                        <Mail size={16} />
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs text-slate-400">
                          Email Address
                        </p>
                        <p className="break-all text-sm font-semibold text-slate-800">
                          {selectedCustomer.email || "Not set"}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* GST information */}
                <div className="border-t border-slate-100 px-5 py-5">
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                    GST Information
                  </h3>

                  <div className="rounded-xl border border-slate-100 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500">GSTIN</span>
                      <span className="text-xs font-semibold text-slate-800">
                        {selectedCustomer.gstin || "Not registered"}
                      </span>
                    </div>

                    {(!selectedCustomer.gstin || selectedCustomer.billing_address) && (
                      <>
                        <div className="my-3 border-t border-slate-100" />
                        <p className="text-xs text-slate-500">
                          Billing address
                        </p>
                        <p className="mt-1 whitespace-pre-line break-words text-sm font-medium text-slate-800">
                          {selectedCustomer.billing_address || "Not added"}
                        </p>
                      </>
                    )}

                    {selectedCustomer.gstin && (
                      <>
                        <div className="my-3 border-t border-slate-100" />

                        <div className="space-y-3">
                          <div>
                            <p className="text-xs text-slate-400">
                              Legal Name
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-800">
                              {selectedCustomer.gst_legal_name ||
                                "Not available"}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-slate-400">
                              Trade Name
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-800">
                              {selectedCustomer.gst_trade_name ||
                                "Not available"}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-slate-400">
                              Registered Address
                            </p>
                            <p className="mt-1 text-sm font-medium text-slate-800">
                              {selectedCustomer.gst_registered_address ||
                                "Not available"}
                            </p>
                          </div>
                        </div>

                        <div className="my-3 border-t border-slate-100" />

                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs text-slate-500">
                            Verification
                          </span>
                          <span
                            className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                              selectedCustomer.gst_verification_status ===
                              "VERIFIED"
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {selectedCustomer.gst_verification_status ||
                              "NOT_VERIFIED"}
                          </span>
                        </div>
                      </>
                    )}

                    <div className="mt-3 border-t border-slate-100 pt-3">
                      <p className="text-xs text-slate-400">GST State</p>
                      <p className="mt-1 text-sm font-semibold text-slate-800">
                        {selectedCustomer.state_name
                          ? `${selectedCustomer.state_name} (${selectedCustomer.state_code || "Code missing"})`
                          : "Not configured"}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Communication permissions */}
                <div className="border-t border-slate-100 px-5 py-5">
                  <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                    Communication Permissions
                  </h3>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
                      <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <MessageCircle size={16} className="text-emerald-600" />
                        WhatsApp Broadcast
                      </span>

                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                          selectedCustomer.whatsapp_consent
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {selectedCustomer.whatsapp_consent
                          ? "Active"
                          : "Disabled"}
                      </span>
                    </div>

                    <div className="flex items-center justify-between rounded-xl bg-slate-50 p-3">
                      <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
                        <Phone size={16} className="text-indigo-600" />
                        Voice Reminders
                      </span>

                      <span
                        className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                          Number(selectedCustomer.voice_call_consent) === 1
                            ? "bg-indigo-100 text-indigo-800"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {Number(selectedCustomer.voice_call_consent) === 1
                          ? "Active"
                          : "Disabled"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Fixed footer */}
              <div className="flex shrink-0 gap-3 border-t border-slate-200 bg-white px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
                <button
                  type="button"
                  onClick={() => openEditModal(selectedCustomer)}
                  className="flex-1 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
                >
                  Edit Profile
                </button>

                <button
                  type="button"
                  onClick={() => handleDeleteCustomer(selectedCustomer)}
                  className="rounded-xl border border-red-200 px-4 py-3 text-red-600 transition hover:bg-red-50"
                >
                  <Trash2 size={17} />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/50 p-3 backdrop-blur-sm sm:p-5">
          <form
            onSubmit={handleSubmit}
            className="flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl"
          >
            {/* Fixed Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-slate-100 bg-slate-50/60 px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600/10 text-indigo-600">
                  <Building2 size={20} />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {editCustomer
                      ? "Edit Customer Profile"
                      : "Add New Customer"}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Configure billing identity, GSTIN, and automated reminders
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={closeModal}
                className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-200/60 hover:text-slate-600"
              >
                <X size={18} />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-5">
              {!editCustomer && <PlanLimit limit="customers" />}

              {/* Form Error Banner */}
              {formError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/90 p-3.5 text-sm text-red-700">
                  <AlertCircle
                    size={18}
                    className="mt-0.5 shrink-0 text-red-600"
                  />
                  <p className="font-medium">{formError}</p>
                </div>
              )}

              {/* Section 1: Basic & Contact Information */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <span>Basic & Contact Details</span>
                  <div className="h-px flex-1 bg-slate-100" />
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Customer / Business Name{" "}
                    <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    name="name"
                    value={form.name}
                    onChange={updateForm}
                    required
                    maxLength={150}
                    placeholder="e.g. Acme Corp or John Doe"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Mobile Number <span className="text-red-500">*</span>
                    </label>
                    <div className="relative">
                      <Phone
                        size={15}
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                      />
                      <input
                        type="tel"
                        name="phone"
                        value={form.phone}
                        onChange={updateForm}
                        required
                        maxLength={20}
                        placeholder="+91 98765 43210"
                        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Email Address{" "}
                      <span className="font-normal text-slate-400">
                        (Optional)
                      </span>
                    </label>
                    <div className="relative">
                      <Mail
                        size={15}
                        className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                      />
                      <input
                        type="email"
                        name="email"
                        value={form.email}
                        onChange={updateForm}
                        maxLength={255}
                        placeholder="billing@domain.com"
                        className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                      />
                    </div>
                  </div>
                </div>
              </section>

              {/* Section 2: GST Registration Card */}
              <section className="rounded-2xl border border-indigo-100/80 bg-gradient-to-b from-indigo-50/60 to-slate-50/40 p-4 sm:p-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                      <FileText size={15} className="text-indigo-600" />
                      GST Registration
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Enter GSTIN to auto-fetch legal name and tax jurisdiction
                    </p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-medium text-slate-500 ring-1 ring-slate-200/70">
                    Optional
                  </span>
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      name="gstin"
                      value={form.gstin}
                      onChange={(e) => {
                        updateForm(e);
                        setGstLookupStatus(null);
                      }}
                      maxLength={15}
                      placeholder="29ABCDE1234F1Z5"
                      className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-slate-900 placeholder:font-sans placeholder:tracking-normal placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-slate-400">
                      {form.gstin.length}/15
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={handleVerifyGstin}
                    disabled={gstLookupLoading || !form.gstin.trim()}
                    className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {gstLookupLoading ? (
                      <LoaderCircle size={16} className="animate-spin" />
                    ) : (
                      <ShieldCheck size={16} />
                    )}
                    {gstLookupLoading ? "Verifying..." : "Verify GSTIN"}
                  </button>
                </div>

                {gstLookupStatus && (
                  <div
                    className={`mt-3 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium ${
                      gstLookupStatus.type === "success"
                        ? "border-emerald-200/80 bg-emerald-50 text-emerald-700"
                        : "border-red-200/80 bg-red-50 text-red-700"
                    }`}
                  >
                    {gstLookupStatus.type === "success" ? (
                      <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                    ) : (
                      <AlertCircle size={15} className="mt-0.5 shrink-0" />
                    )}
                    <span>{gstLookupStatus.message}</span>
                  </div>
                )}

                {form.gstin && (
                  <div className="mt-4 grid grid-cols-1 gap-3 border-t border-indigo-100/80 pt-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Legal Name
                      </label>
                      <input
                        value={form.legal_name}
                        readOnly
                        placeholder="Auto-filled on verification"
                        className="w-full rounded-xl border border-slate-200/80 bg-slate-100/70 px-3 py-2 text-xs font-medium text-slate-700 outline-none"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                        Trade Name
                      </label>
                      <input
                        value={form.trade_name}
                        readOnly
                        placeholder="Auto-filled on verification"
                        className="w-full rounded-xl border border-slate-200/80 bg-slate-100/70 px-3 py-2 text-xs font-medium text-slate-700 outline-none"
                      />
                    </div>
                  </div>
                )}
              </section>

              {/* Section 3: Billing Address & Tax Jurisdiction */}
              <section className="space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <MapPin size={13} />
                  <span>Billing Address & Place of Supply</span>
                  <div className="h-px flex-1 bg-slate-100" />
                </div>

                {form.gstin.trim() && (
                  <div>
                    <label
                      htmlFor="customer-registered-address"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      GST registered address
                    </label>
                    <textarea
                      id="customer-registered-address"
                      name="address"
                      value={form.address}
                      onChange={updateForm}
                      rows={2}
                      maxLength={2000}
                      placeholder="Added when you verify the GSTIN"
                      className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                    />
                  </div>
                )}

                <div hidden={!showBillingAddress}>
                  <label
                    htmlFor="customer-billing-address"
                    className="mb-1.5 block text-xs font-semibold text-slate-700"
                  >
                    Billing address (optional)
                  </label>
                  <textarea
                    id="customer-billing-address"
                    name="billing_address"
                    value={form.billing_address}
                    onChange={updateForm}
                    rows={3}
                    maxLength={500}
                    placeholder="Building, street, city and PIN code"
                    className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                  />
                <p className="mt-1 text-xs text-slate-500">
                    {form.gstin.trim()
                      ? "Invoices use this only if there's no registered address."
                      : "Shown on new invoices. Older invoices don't change."}
                  </p>
                </div>

                <div>
                  <div>
                    <label
                      htmlFor="customer-state"
                      className="mb-1.5 block text-xs font-semibold text-slate-700"
                    >
                      State / UT
                    </label>
                    <select
                      id="customer-state"
                      name="state_code"
                      value={form.state_code}
                      onChange={(e) => {
                        const selected = INDIAN_STATES.find(
                          (state) => state.code === e.target.value,
                        );

                        setForm((current) => ({
                          ...current,
                          state_code: e.target.value,
                          state_name: selected?.name || "",
                        }));
                      }}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 outline-none transition focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                    >
                      <option value="">Select state</option>
                      {INDIAN_STATES.map((state) => (
                        <option key={state.code} value={state.code}>
                          {state.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  </div>
                <p className="text-xs text-slate-400">
                  State selection determines whether CGST/SGST or IGST applies
                  on invoices.
                </p>
              </section>

              {/* Section 4: Communication Permissions */}
              <section className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                  <Bell size={13} />
                  <span>Communication Permissions</span>
                  <div className="h-px flex-1 bg-slate-100" />
                </div>

                <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200/80 bg-slate-50/40 px-4">
                  <div className="py-3">
                    <ToggleRow
                      label="WhatsApp Reminders"
                      description="Opt-in to automated statement links and payment alerts"
                      name="whatsapp_consent"
                      checked={form.whatsapp_consent}
                      onChange={updateForm}
                    />
                  </div>

                  <div className="py-3">
                    <ToggleRow
                      label="AI Voice Reminders"
                      description="Enable dynamic voice notification followups"
                      name="voice_call_consent"
                      checked={form.voice_call_consent}
                      onChange={updateForm}
                    />
                  </div>
                </div>
              </section>
            </div>

            {/* Fixed Footer */}
            <div className="flex shrink-0 items-center justify-end gap-3 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <button
                type="button"
                onClick={closeModal}
                disabled={saving}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={saving || gstLookupLoading}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving && <LoaderCircle size={16} className="animate-spin" />}
                {saving
                  ? "Saving..."
                  : editCustomer
                    ? "Update Customer"
                    : "Save Customer"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function StatCard({ icon: Icon, label, value, subtext, accent, badge }) {
  const accentClasses = {
    indigo: "bg-indigo-50 text-indigo-600 border-indigo-100",

    amber: "bg-amber-50 text-amber-600 border-amber-100",

    emerald: "bg-emerald-50 text-emerald-600 border-emerald-100",
  }[accent];

  return (
    <div className="relative rounded-2xl border border-slate-200/70 bg-white p-5 shadow-[0_2px_10px_rgba(15,23,42,0.04)] transition-shadow hover:shadow-md">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">
          {label}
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

      <p className="mt-1 text-xs text-slate-400">{subtext}</p>
    </div>
  );
}

function ToggleRow({ label, description, name, checked, onChange }) {
  return (
    <label className="flex items-center justify-between rounded-xl border border-slate-200/80 p-3 hover:bg-slate-50/50 cursor-pointer transition">
      <div className="pr-3">
        <p className="text-xs font-bold text-slate-800">{label}</p>

        <p className="text-xs text-slate-500">{description}</p>
      </div>

      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={onChange}
        className="h-4 w-4 rounded accent-indigo-600"
      />
    </label>
  );
}
