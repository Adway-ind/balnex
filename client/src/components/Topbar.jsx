
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  Menu,
  CheckCheck,
  Check,
  Loader2,
  X,
  Inbox,
  Trash2,
  Plus,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import api from "../services/api";
import { openCollect } from "../lib/shop";
import { useShop } from "../lib/shopBrand";
import { Button, ShopMark } from "./ui";

function formatDate(date) {
  if (!date) return "";

  const parsedDate = new Date(date);

  if (Number.isNaN(parsedDate.getTime())) return "";

  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(parsedDate);
}

export default function Topbar({ onMenuClick }) {
  const navigate = useNavigate();
  const notificationRef = useRef(null);
  const shop = useShop();

  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [selectedNotification, setSelectedNotification] = useState(null);
  const [clearingId, setClearingId] = useState(null);
  const [clearingAll, setClearingAll] = useState(false);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const fetchNotifications = useCallback(async () => {
    try {
      const [listResponse, countResponse] = await Promise.all([
        api.get("/notifications"),
        api.get("/notifications/unread-count"),
      ]);

      if (listResponse.data.success) {
        setNotifications(listResponse.data.data || []);
      }

      if (countResponse.data.success) {
        setUnreadCount(Number(countResponse.data.unreadCount) || 0);
      }

      setError("");
    } catch (err) {
      console.error("Notification loading failed:", err);
      setError("Unable to load notifications.");
    }
  }, []);

  // Initial loading and automatic refresh every 30 seconds.
  useEffect(() => {
    fetchNotifications();

    const interval = setInterval(fetchNotifications, 30000);

    return () => clearInterval(interval);
  }, [fetchNotifications]);

  // Refresh when the notification panel opens.
  useEffect(() => {
    if (open) {
      setLoading(true);

      fetchNotifications().finally(() => {
        setLoading(false);
      });
    }
  }, [open, fetchNotifications]);

  // Close dropdown when clicking outside.
  useEffect(() => {
    function handleOutsideClick(event) {
      if (
        notificationRef.current &&
        !notificationRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, []);

  const handleMarkRead = async (notificationId) => {
    try {
      setUpdatingId(notificationId);

      await api.patch(`/notifications/${notificationId}/read`);

      setNotifications((previous) =>
        previous.map((item) =>
          item.id === notificationId
            ? { ...item, is_read: 1, read_at: new Date().toISOString() }
            : item,
        ),
      );

      setUnreadCount((previous) => Math.max(0, previous - 1));
    } catch (err) {
      console.error("Mark notification as read failed:", err);
      setError("Unable to update notification.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      setMarkingAll(true);

      await api.patch("/notifications/read-all");

      setNotifications((previous) =>
        previous.map((item) => ({
          ...item,
          is_read: 1,
          read_at: item.read_at || new Date().toISOString(),
        })),
      );

      setUnreadCount(0);
    } catch (err) {
      console.error("Mark all notifications as read failed:", err);
      setError("Unable to update notifications.");
    } finally {
      setMarkingAll(false);
    }
  };

  const handleClearNotification = async (notification) => {
    try {
      setClearingId(notification.id);
      await api.delete(`/notifications/${notification.id}`);

      setNotifications((previous) =>
        previous.filter((item) => item.id !== notification.id),
      );

      if (isUnread(notification)) {
        setUnreadCount((previous) => Math.max(0, previous - 1));
      }

      setSelectedNotification((previous) =>
        previous?.id === notification.id ? null : previous,
      );
      setError("");
    } catch (err) {
      console.error("Clear notification failed:", err);
      setError("Unable to clear notification.");
    } finally {
      setClearingId(null);
    }
  };

  const handleClearAllNotifications = async () => {
    try {
      setClearingAll(true);
      await api.delete("/notifications");

      setNotifications([]);
      setUnreadCount(0);
      setSelectedNotification(null);
      setConfirmClearAll(false);
      setError("");
    } catch (err) {
      console.error("Clear all notifications failed:", err);
      setError("Unable to clear notifications.");
    } finally {
      setClearingAll(false);
    }
  };

  const handleNotificationClick = async (notification) => {
    // Open the full notification first. Reading the content must not depend
    // on whether the optional read-status update succeeds.
    setSelectedNotification(notification);
    setOpen(false);

    if (!isUnread(notification)) return;

    try {
      setUpdatingId(notification.id);
      await api.patch(`/notifications/${notification.id}/read`);

      setNotifications((previous) =>
        previous.map((item) =>
          item.id === notification.id
            ? { ...item, is_read: 1, read_at: new Date().toISOString() }
            : item,
        ),
      );
      setSelectedNotification((previous) =>
        previous && previous.id === notification.id
          ? { ...previous, is_read: 1, read_at: new Date().toISOString() }
          : previous,
      );
      setUnreadCount((previous) => Math.max(0, previous - 1));
    } catch (err) {
      console.error("Mark notification as read failed:", err);
      setError("Notification opened, but its read status could not be updated.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleNotificationAction = () => {
    const actionUrl = selectedNotification?.action_url;

    if (
      typeof actionUrl === "string" &&
      actionUrl.startsWith("/") &&
      !actionUrl.startsWith("//")
    ) {
      setSelectedNotification(null);
      navigate(actionUrl);
    }
  };

  const isUnread = (notification) =>
    Number(notification.is_read) === 0;

  return (
    <>
    <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 lg:px-8">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={onMenuClick}
          className="grid h-11 w-11 place-items-center rounded-lg text-slate-700 hover:bg-slate-100 lg:hidden"
          aria-label="Open navigation"
        >
          <Menu size={20} />
        </button>

        <span className="min-w-0 lg:hidden">
          <ShopMark shop={shop} />
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-3 sm:gap-5">
        <div className="hidden lg:block">
          <Button variant="accent" onClick={() => openCollect()}>
            <Plus size={17} />
            Collect payment
          </Button>
        </div>

        {/* Notification bell */}
        <div className="relative" ref={notificationRef}>
          <button
            onClick={() => setOpen((previous) => !previous)}
            className={`relative grid h-11 w-11 place-items-center rounded-lg border transition ${
              open
                ? "border-violet-200 bg-violet-50 text-violet-700"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
            aria-label={`Notifications, ${unreadCount} unread`}
            aria-expanded={open}
            aria-haspopup="true"
          >
            <Bell size={19} />

            {unreadCount > 0 && (
              <span className="absolute -right-1 -top-1 flex h-[19px] min-w-[19px] items-center justify-center rounded-full border-2 border-white bg-rose-500 px-1 text-xs font-bold text-white">
                {unreadCount > 99 ? "99+" : unreadCount}
              </span>
            )}
          </button>

          {/* Notification dropdown */}
          {open && (
            <div className="absolute right-0 top-[52px] z-50 w-[calc(100vw-32px)] max-w-[390px] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Notifications
                  </h3>

                  <p className="mt-1 text-xs text-slate-500">
                    {unreadCount} unread notifications
                  </p>
                </div>

                <div className="flex items-center gap-1">
                  {notifications.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(true)}
                      disabled={clearingAll || markingAll}
                      className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                    >
                      <Trash2 size={14} />
                      <span className="hidden sm:inline">Clear all</span>
                    </button>
                  )}
                  {unreadCount > 0 && (
                    <button
                      onClick={handleMarkAllRead}
                      disabled={markingAll}
                      className="flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-violet-700 hover:bg-violet-50 disabled:opacity-50"
                    >
                      {markingAll ? (
                        <Loader2 size={14} className="animate-spin" />
                      ) : (
                        <CheckCheck size={15} />
                      )}
                      <span className="hidden sm:inline">
                        Mark all read
                      </span>
                    </button>
                  )}

                  <button
                    onClick={() => setOpen(false)}
                    className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    aria-label="Close notifications"
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>

              {/* Notification list */}
              <div className="max-h-[420px] overflow-y-auto">
                {loading && notifications.length === 0 ? (
                  <div className="flex justify-center py-12">
                    <Loader2
                      size={23}
                      className="animate-spin text-violet-600"
                    />
                  </div>
                ) : error && notifications.length === 0 ? (
                  <div className="px-5 py-10 text-center">
                    <p className="text-sm text-rose-600">{error}</p>
                    <button
                      onClick={fetchNotifications}
                      className="mt-3 text-xs font-semibold text-violet-700"
                    >
                      Try again
                    </button>
                  </div>
                ) : notifications.length === 0 ? (
                  <div className="flex flex-col items-center px-5 py-12 text-center">
                    <div className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400">
                      <Inbox size={22} />
                    </div>

                    <p className="mt-3 text-sm font-semibold text-slate-800">
                      You're all caught up
                    </p>

                    <p className="mt-1 text-xs text-slate-500">
                      New notifications will appear here.
                    </p>
                  </div>
                ) : (
                  notifications.map((notification) => (
                    <div
                      key={notification.id}
                      className={`group flex gap-3 border-b border-slate-100 px-4 py-4 transition hover:bg-slate-50 ${
                        isUnread(notification) ? "bg-violet-50/40" : ""
                      }`}
                    >
                      <button
                        onClick={() =>
                          handleNotificationClick(notification)
                        }
                        className="flex min-w-0 flex-1 gap-3 text-left"
                      >
                        <span
                          className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${
                            isUnread(notification)
                              ? "bg-violet-600"
                              : "bg-slate-200"
                          }`}
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p
                              className={`text-sm ${
                                isUnread(notification)
                                  ? "font-bold text-slate-900"
                                  : "font-medium text-slate-700"
                              }`}
                            >
                              {notification.title}
                            </p>

                            {notification.priority === "HIGH" ||
                            notification.priority === "CRITICAL" ? (
                              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-xs font-bold uppercase text-rose-600">
                                {notification.priority}
                              </span>
                            ) : null}
                          </div>

                          <p className="mt-1 line-clamp-2 text-xs leading-5 text-slate-500">
                            {notification.message}
                          </p>

                          <p className="mt-2 text-xs text-slate-400">
                            {formatDate(notification.created_at)}
                          </p>
                        </div>
                      </button>

                      <div className="mt-0.5 flex shrink-0 items-start gap-1">
                        {isUnread(notification) && (
                          <button
                            type="button"
                            onClick={() => handleMarkRead(notification.id)}
                            disabled={updatingId === notification.id || clearingId === notification.id}
                            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-violet-100 hover:text-violet-700 disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100"
                            title="Mark as read"
                            aria-label={`Mark ${notification.title} as read`}
                          >
                            {updatingId === notification.id ? (
                              <Loader2 size={15} className="animate-spin" />
                            ) : (
                              <Check size={16} />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleClearNotification(notification)}
                          disabled={clearingId === notification.id || updatingId === notification.id}
                          className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100"
                          title="Clear notification"
                          aria-label={`Clear ${notification.title}`}
                        >
                          {clearingId === notification.id ? (
                            <Loader2 size={15} className="animate-spin" />
                          ) : (
                            <Trash2 size={15} />
                          )}
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Footer */}
              {notifications.length > 0 && (
                <div className="border-t border-slate-100 px-4 py-3 text-center">
                  <span className="text-xs text-slate-400">
                    Showing latest {notifications.length} notifications
                  </span>
                </div>
              )}
            </div>
          )}
        </div>

      </div>
      </header>

      {/* Confirm clearing all notifications */}
      {confirmClearAll && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !clearingAll) {
              setConfirmClearAll(false);
            }
          }}
        >
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="clear-notifications-title"
            aria-describedby="clear-notifications-description"
            className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
          >
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
              <Trash2 size={20} />
            </div>
            <h2 id="clear-notifications-title" className="mt-4 text-base font-bold text-slate-900">
              Clear all notifications?
            </h2>
            <p id="clear-notifications-description" className="mt-2 text-sm leading-6 text-slate-600">
              This will hide all {notifications.length} notifications from your notification centre.
              This action cannot be undone from the dashboard.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                disabled={clearingAll}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleClearAllNotifications}
                disabled={clearingAll}
                className="inline-flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {clearingAll && <Loader2 size={14} className="animate-spin" />}
                {clearingAll ? "Clearing..." : "Clear all"}
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Full notification reader */}
      {selectedNotification && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-sm"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setSelectedNotification(null);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="notification-reader-title"
            className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4 sm:px-6">
              <div className="min-w-0">
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold uppercase tracking-wide text-violet-700">
                    Platform notification
                  </span>
                  {selectedNotification.priority && (
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-bold uppercase ${
                        selectedNotification.priority === "CRITICAL" ||
                        selectedNotification.priority === "HIGH"
                          ? "bg-rose-50 text-rose-700"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {selectedNotification.priority}
                    </span>
                  )}
                </div>
                <h2
                  id="notification-reader-title"
                  className="break-words text-lg font-bold text-slate-900"
                >
                  {selectedNotification.title}
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  {formatDate(selectedNotification.created_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNotification(null)}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                aria-label="Close notification"
              >
                <X size={18} />
              </button>
            </div>

            <div className="max-h-[60vh] overflow-y-auto px-5 py-5 sm:px-6">
              <p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-700">
                {selectedNotification.message}
              </p>
            </div>

            <div className="flex flex-col-reverse gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <span className="text-xs text-slate-500">
                {Number(selectedNotification.is_read) === 1
                  ? "Read"
                  : "Unread"}
              </span>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedNotification(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100"
                >
                  Close
                </button>
                {typeof selectedNotification.action_url === "string" &&
                  selectedNotification.action_url.startsWith("/") &&
                  !selectedNotification.action_url.startsWith("//") && (
                    <button
                      type="button"
                      onClick={handleNotificationAction}
                      className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-violet-700"
                    >
                      Open destination
                    </button>
                  )}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
