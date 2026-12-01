import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../services/api";
import {
  Search,
  RefreshCw,
  RotateCcw,
  Trash2,
  Building2,
  Users,
  CalendarDays,
  Clock,
  AlertCircle,
  CheckCircle2,
  LoaderCircle,
  History,
} from "lucide-react";

function getErrorMessage(error) {
  return (
    error.response?.data?.message ||
    error.message ||
    "Something went wrong. Please try again."
  );
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function StatusBadge({ restored }) {
  return restored ? (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
      Restored
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700 ring-1 ring-inset ring-rose-600/20">
      <span className="h-1.5 w-1.5 rounded-full bg-rose-600" />
      Deleted
    </span>
  );
}

function StatCard({ title, value, icon: Icon, description, accent, badge }) {
  const accentClasses =
    {
      indigo: "bg-indigo-50 text-indigo-600 border-indigo-100",
      rose: "bg-rose-50 text-rose-600 border-rose-100",
      emerald: "bg-emerald-50 text-emerald-600 border-emerald-100",
    }[accent] || "bg-indigo-50 text-indigo-600 border-indigo-100";

  return (
    <div className="relative rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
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
          <span className="rounded-md bg-rose-100 px-1.5 py-0.5 text-xs font-bold text-rose-800">
            {badge}
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}

export default function DeletionHistory() {
  const [records, setRecords] = useState([]);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [restoringId, setRestoringId] = useState(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const fetchHistory = useCallback(async (isRefresh = false) => {
    if (isRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    setError("");

    try {
      const response = await api.get("/customers/deletion-history");

      if (response.data?.success === false) {
        throw new Error(
          response.data.message || "Could not load deletion history.",
        );
      }

      const payload = response.data?.data;
      setRecords(Array.isArray(payload) ? payload : []);
    } catch (err) {
      console.error("Deletion history error:", err);
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const filteredRecords = useMemo(() => {
    const term = search.trim().toLowerCase();

    return records.filter((record) => {
      const matchesSearch =
        !term ||
        [
          record.customer_name,
          record.customer_phone,
          record.customer_email,
          record.deletion_reason,
          record.deleted_by,
        ].some((value) =>
          String(value || "")
            .toLowerCase()
            .includes(term),
        );

      const type = String(record.customer_type || "").toUpperCase();
      const matchesType = typeFilter === "ALL" || type === typeFilter;

      const restored = Boolean(record.restored_at);
      const matchesStatus =
        statusFilter === "ALL" ||
        (statusFilter === "DELETED" && !restored) ||
        (statusFilter === "RESTORED" && restored);

      return matchesSearch && matchesType && matchesStatus;
    });
  }, [records, search, typeFilter, statusFilter]);

  const deletedCount = useMemo(
    () => records.filter((record) => !record.restored_at).length,
    [records],
  );

  const restoredCount = useMemo(
    () => records.filter((record) => Boolean(record.restored_at)).length,
    [records],
  );

  async function handleRestore(record) {
    if (record.restored_at) return;

    const confirmed = window.confirm(
      `Restore "${record.customer_name}"?\n\nThe record will return to active directories.`,
    );

    if (!confirmed) return;

    setRestoringId(record.id);
    setError("");
    setSuccess("");

    try {
      const response = await api.post(
        `/customers/deletion-history/${record.id}/restore`,
      );

      if (response.data?.success === false) {
        throw new Error(
          response.data.message || "Could not restore this record.",
        );
      }

      setSuccess(`"${record.customer_name}" has been restored successfully.`);
      await fetchHistory(true);
    } catch (err) {
      console.error("Restore error:", err);
      setError(getErrorMessage(err));
    } finally {
      setRestoringId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Deletion History
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            See deleted customers and restore them if needed.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => fetchHistory(true)}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
          >
            <RefreshCw size={15} className={refreshing ? "animate-spin" : ""} />
            <span>Sync Log</span>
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
            <p className="font-medium text-xs sm:text-sm">{error}</p>
          </div>
          <button
            type="button"
            onClick={() => setError("")}
            className="rounded-lg p-1 text-rose-600 transition hover:bg-rose-100"
          >
            ✕
          </button>
        </div>
      )}

      {success && (
        <div
          role="status"
          className="flex items-center justify-between rounded-xl border border-emerald-200/80 bg-emerald-50/70 p-4 text-sm text-emerald-800 shadow-sm backdrop-blur"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 size={18} className="shrink-0 text-emerald-600" />
            <p className="font-medium text-xs sm:text-sm">{success}</p>
          </div>
          <button
            type="button"
            onClick={() => setSuccess("")}
            className="rounded-lg p-1 text-emerald-600 transition hover:bg-emerald-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* Metric Cards */}
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        <StatCard
          title="Total Audit Events"
          value={loading ? "—" : records.length}
          description="Historical deletion operations logged"
          icon={History}
          accent="indigo"
        />
        <StatCard
          title="Awaiting Restoration"
          value={loading ? "—" : deletedCount}
          description="Inactive client records in recycle state"
          icon={Trash2}
          accent="rose"
          badge={deletedCount > 0 ? "Archived" : null}
        />
        <StatCard
          title="Recovered Records"
          value={loading ? "—" : restoredCount}
          description="Successfully restored to active directories"
          icon={CheckCircle2}
          accent="emerald"
        />
      </div>

      {/* Main Table Container */}
      <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm">
        {/* Toolbar & Filter Bar */}
        <div className="flex flex-col gap-4 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { id: "ALL", label: `All (${records.length})` },
              { id: "DELETED", label: `Deleted (${deletedCount})` },
              { id: "RESTORED", label: `Restored (${restoredCount})` },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  statusFilter === tab.id
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}

            <span className="mx-1 h-4 w-px bg-slate-200" />

            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none transition focus:border-indigo-400 focus:bg-white"
            >
              <option value="ALL">All Entity Types</option>
              <option value="INDIVIDUAL">Individuals</option>
              <option value="COMPANY">Companies</option>
            </select>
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
              placeholder="Search name, reason, actor..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-2 pl-9 pr-4 text-xs font-medium text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-indigo-400 focus:bg-white focus:ring-4 focus:ring-indigo-50"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-24 text-slate-400">
            <LoaderCircle size={32} className="animate-spin text-indigo-600" />
            <p className="mt-3 text-xs font-medium tracking-wide">
              Loading deletion history...
            </p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
              <History size={22} />
            </div>
            <p className="mt-3 text-sm font-semibold text-slate-800">
              No deletion logs found
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-500">
              {search || typeFilter !== "ALL" || statusFilter !== "ALL"
                ? "No audit records match your current filters."
                : "No customer records have been deleted yet."}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[950px] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/60 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="py-3.5 pl-6 pr-4">Entity</th>
                  <th className="px-4 py-3.5">Type</th>
                  <th className="px-4 py-3.5">Deleted Details</th>
                  <th className="px-4 py-3.5">Justification / Reason</th>
                  <th className="px-4 py-3.5">Status</th>
                  <th className="py-3.5 pl-4 pr-6 text-right">Action</th>
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {filteredRecords.map((record) => {
                  const restored = Boolean(record.restored_at);
                  const isRestoring = restoringId === record.id;
                  const isCompany =
                    String(record.customer_type).toUpperCase() === "COMPANY";

                  return (
                    <tr
                      key={record.id}
                      className="group transition hover:bg-slate-50/70"
                    >
                      {/* Name & Contact */}
                      <td className="py-4 pl-6 pr-4">
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-bold ring-1 ring-inset ${
                              isCompany
                                ? "bg-indigo-50 text-indigo-700 ring-indigo-600/20"
                                : "bg-sky-50 text-sky-700 ring-sky-600/20"
                            }`}
                          >
                            {isCompany ? (
                              <Building2 size={16} />
                            ) : (
                              <Users size={16} />
                            )}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900 group-hover:text-indigo-600 transition">
                              {record.customer_name || "Unnamed record"}
                            </p>
                            <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                              <span>ID: #{record.customer_id}</span>
                              {record.customer_phone && (
                                <>
                                  <span>•</span>
                                  <span>{record.customer_phone}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Type Badge */}
                      <td className="px-4 py-4">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">
                          {isCompany ? "Company" : "Individual"}
                        </span>
                      </td>

                      {/* Deleted Timestamp & Actor */}
                      <td className="px-4 py-4 text-xs">
                        <span className="inline-flex items-center gap-1.5 font-medium text-slate-700">
                          <CalendarDays size={13} className="text-slate-400" />
                          {formatDate(record.deleted_at)}
                        </span>
                        <p className="text-slate-400 mt-0.5">
                          By: {record.deleted_by || "System Admin"}
                        </p>
                      </td>

                      {/* Justification */}
                      <td className="max-w-xs px-4 py-4 text-xs">
                        <p className="line-clamp-2 rounded-lg bg-slate-50/80 p-2 text-slate-600 ring-1 ring-slate-200/50">
                          {record.deletion_reason ||
                            "No explicit reason logged."}
                        </p>
                      </td>

                      {/* Status */}
                      <td className="px-4 py-4">
                        <div className="space-y-1">
                          <StatusBadge restored={restored} />
                          {restored && (
                            <p className="flex items-center gap-1 text-xs text-slate-400">
                              <Clock size={11} />
                              {formatDate(record.restored_at)}
                            </p>
                          )}
                        </div>
                      </td>

                      {/* Action */}
                      <td className="py-4 pl-4 pr-6 text-right">
                        <button
                          type="button"
                          onClick={() => handleRestore(record)}
                          disabled={restored || isRestoring}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 shadow-2xs transition hover:bg-indigo-100 hover:border-indigo-300 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          {isRestoring ? (
                            <LoaderCircle size={13} className="animate-spin" />
                          ) : (
                            <RotateCcw size={13} />
                          )}
                          <span>
                            {restored
                              ? "Restored"
                              : isRestoring
                                ? "Restoring..."
                                : "Restore"}
                          </span>
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && filteredRecords.length > 0 && (
          <div className="border-t border-slate-100 px-6 py-3.5 text-xs text-slate-500">
            Showing {filteredRecords.length} of {records.length} audit records.
          </div>
        )}
      </section>
    </div>
  );
}
