import { useCallback, useEffect, useState } from "react";
import {
  Bell, Check, CheckCheck, Clock3, RefreshCw, Search, Trash2,
  Inbox, ChevronLeft, ChevronRight, AlertCircle,
} from "lucide-react";
import api from "../services/api";

const TABS = [
  { key: "all", label: "All" },
  { key: "unread", label: "Unread" },
  { key: "read", label: "Read" },
  { key: "cleared", label: "Cleared" },
];

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit",
  }).format(date);
}

function getStatus(notification) {
  if (Number(notification.is_cleared) === 1) return "Cleared";
  return Number(notification.is_read) === 1 ? "Read" : "Unread";
}

export default function Notifications() {
  const [activeTab, setActiveTab] = useState("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1, limit: 10, total: 0, totalPages: 0,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(null);
  const [updatingId, setUpdatingId] = useState(null);

  const loadNotifications = useCallback(async ({ quiet = false } = {}) => {
    if (quiet) setRefreshing(true);
    else setLoading(true);

    try {
      const response = await api.get("/notifications/history", {
        params: { status: activeTab, search, page, limit: 10 },
      });

      if (!response.data?.success) {
        throw new Error(response.data?.message || "Unable to load notifications.");
      }

      setItems(Array.isArray(response.data.data) ? response.data.data : []);
      setPagination(response.data.pagination || {
        page, limit: 10, total: 0, totalPages: 0,
      });
      setError("");
    } catch (err) {
      console.error("Notification history load failed:", err);
      setError(err.response?.data?.message || err.message || "Unable to load notification history.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeTab, search, page]);

  useEffect(() => {
    loadNotifications();
  }, [loadNotifications]);

  const submitSearch = (event) => {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  };

  const changeTab = (tab) => {
    setActiveTab(tab);
    setPage(1);
    setSelected(null);
  };

  const markAsRead = async (notification) => {
    if (Number(notification.is_read) === 1 || Number(notification.is_cleared) === 1) return;

    try {
      setUpdatingId(notification.id);
      await api.patch(`/notifications/${notification.id}/read`);
      setItems((previous) => previous.map((item) =>
        item.id === notification.id
          ? { ...item, is_read: 1, read_at: new Date().toISOString() }
          : item
      ));
      setSelected((previous) => previous?.id === notification.id
        ? { ...previous, is_read: 1, read_at: new Date().toISOString() }
        : previous
      );
    } catch (err) {
      setError(err.response?.data?.message || "Unable to mark notification as read.");
    } finally {
      setUpdatingId(null);
    }
  };

  const clearNotification = async (notification) => {
    if (Number(notification.is_cleared) === 1) return;
    try {
      setUpdatingId(notification.id);
      await api.delete(`/notifications/${notification.id}`);
      if (selected?.id === notification.id) setSelected(null);
      await loadNotifications({ quiet: true });
    } catch (err) {
      setError(err.response?.data?.message || "Unable to clear notification.");
    } finally {
      setUpdatingId(null);
    }
  };

  const totalPages = Number(pagination.totalPages) || 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-violet-100 text-violet-700">
              <Bell size={20} />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-950">Notification History</h1>
              <p className="mt-0.5 text-sm text-slate-500">Review and manage your business notifications.</p>
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => loadNotifications({ quiet: true })}
          disabled={refreshing || loading}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw size={16} className={refreshing ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Notification status">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={activeTab === tab.key}
                onClick={() => changeTab(tab.key)}
                className={`rounded-xl px-4 py-2 text-sm font-semibold transition ${
                  activeTab === tab.key
                    ? "bg-violet-600 text-white shadow-sm"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <form onSubmit={submitSearch} className="flex w-full gap-2 lg:max-w-sm">
            <div className="relative min-w-0 flex-1">
              <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                value={searchInput}
                onChange={(event) => setSearchInput(event.target.value)}
                placeholder="Search notifications..."
                className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet-400 focus:ring-2 focus:ring-violet-100"
              />
            </div>
            <button type="submit" className="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">
              Search
            </button>
          </form>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">
          <AlertCircle size={17} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="font-semibold text-slate-900">
              {TABS.find((tab) => tab.key === activeTab)?.label} notifications
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {Number(pagination.total) || 0} result{Number(pagination.total) === 1 ? "" : "s"}
            </p>
          </div>
          {activeTab === "cleared" && (
            <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
              Soft-cleared records
            </span>
          )}
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-slate-500">
            <RefreshCw size={17} className="animate-spin" /> Loading notifications...
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400">
              <Inbox size={22} />
            </div>
            <h3 className="mt-3 font-semibold text-slate-800">No notifications found</h3>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              {search ? "Try another search term or clear your search." : "There are no notifications in this category yet."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {items.map((notification) => {
              const unread = Number(notification.is_read) === 0 && Number(notification.is_cleared) === 0;
              const cleared = Number(notification.is_cleared) === 1;
              return (
                <div key={notification.id} className="flex flex-col gap-3 p-4 transition hover:bg-slate-50/70 sm:flex-row sm:items-start sm:justify-between sm:px-5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelected(notification);
                      if (unread) markAsRead(notification);
                    }}
                    className="flex min-w-0 flex-1 gap-3 text-left"
                  >
                    <div className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                      unread ? "bg-violet-100 text-violet-700" : "bg-slate-100 text-slate-500"
                    }`}>
                      {unread ? <Bell size={17} /> : <CheckCheck size={17} />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`truncate text-sm ${unread ? "font-bold text-slate-900" : "font-semibold text-slate-700"}`}>
                          {notification.title || "Notification"}
                        </p>
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          cleared ? "bg-slate-100 text-slate-600" :
                          unread ? "bg-violet-100 text-violet-700" :
                          "bg-emerald-50 text-emerald-700"
                        }`}>{getStatus(notification)}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-sm text-slate-500">{notification.message}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                        <span className="inline-flex items-center gap-1"><Clock3 size={12} />{formatDate(notification.created_at)}</span>
                        {notification.category && <span>{notification.category}</span>}
                        {notification.priority && <span>{notification.priority}</span>}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2 pl-12 sm:pl-0">
                    {!cleared && unread && (
                      <button
                        type="button"
                        onClick={() => markAsRead(notification)}
                        disabled={updatingId === notification.id}
                        title="Mark as read"
                        className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-white hover:text-violet-700 disabled:opacity-50"
                      >
                        <Check size={16} />
                      </button>
                    )}
                    {!cleared && (
                      <button
                        type="button"
                        onClick={() => clearNotification(notification)}
                        disabled={updatingId === notification.id}
                        title="Clear notification"
                        className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelected(notification)}
                      className="rounded-lg px-3 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-50"
                    >
                      View
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {!loading && totalPages > 1 && (
          <div className="flex flex-col gap-3 border-t border-slate-100 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-slate-500">Page {pagination.page} of {totalPages}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              ><ChevronLeft size={15} /> Previous</button>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                disabled={page >= totalPages}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
              >Next <ChevronRight size={15} /></button>
            </div>
          </div>
        )}
      </div>

      {selected && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setSelected(null);
        }}>
          <section role="dialog" aria-modal="true" aria-labelledby="notification-detail-title" className="w-full max-w-xl rounded-2xl bg-white shadow-2xl">
            <div className="flex items-start justify-between border-b border-slate-100 p-5">
              <div className="min-w-0 pr-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-violet-600">Notification details</p>
                <h2 id="notification-detail-title" className="mt-1 text-lg font-bold text-slate-900">{selected.title || "Notification"}</h2>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Close details">×</button>
            </div>
            <div className="space-y-4 p-5">
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{selected.message}</p>
              <div className="grid grid-cols-2 gap-3 rounded-xl bg-slate-50 p-3 text-xs">
                <div><p className="text-slate-400">Received</p><p className="mt-1 font-medium text-slate-700">{formatDate(selected.created_at)}</p></div>
                <div><p className="text-slate-400">Status</p><p className="mt-1 font-medium text-slate-700">{getStatus(selected)}</p></div>
                {selected.read_at && <div><p className="text-slate-400">Read at</p><p className="mt-1 font-medium text-slate-700">{formatDate(selected.read_at)}</p></div>}
                {selected.category && <div><p className="text-slate-400">Category</p><p className="mt-1 font-medium text-slate-700">{selected.category}</p></div>}
              </div>
              {selected.action_url && !selected.is_cleared && (
                <button
                  type="button"
                  onClick={() => {
                    const path = selected.action_url;
                    if (typeof path === "string" && path.startsWith("/") && !path.startsWith("//")) window.location.assign(path);
                  }}
                  className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700"
                >Open destination</button>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
