import { useState, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import {
  Bell,
  Trash2,
  Check,
  CheckCheck,
  Filter,
  Clock,
  BookOpen,
  Trophy,
  Gift,
  AlertCircle,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  notificationId,
  notificationIsRead,
  notificationTarget,
  openNotificationTarget,
  readNotificationPage,
  publishNotificationChange,
  NOTIFICATIONS_CHANGED,
} from "../../shared/utils/notificationState";
import { useConfirm } from "../../shared/components/common/ConfirmModal";
import {
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  deleteNotification,
  clearAllNotifications,
} from "../../shared/lib/dataService";

const PAGE_SIZE = 20;
const EMPTY_ROWS = [];

export default function Notifications() {
  const { user } = useAuth();
  const viewer = user?.id ?? user?._id ?? null;
  const ownerRef = useRef(viewer);
  ownerRef.current = viewer;
  const navigate = useNavigate();
  const { confirm, ConfirmDialog } = useConfirm();
  const [filter, setFilter] = useState("all");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState(null);
  const [failure, setFailure] = useState(null);
  const [pendingKeys, setPendingKeys] = useState(() => new Set());
  const pendingRef = useRef(new Set());
  const scope = JSON.stringify([viewer, filter, page, retry]);
  const current = result?.scope === scope ? result : null;
  const notifications = current?.rows ?? EMPTY_ROWS;
  const error = failure?.scope === scope ? failure.message : null;
  const loading = Boolean(viewer != null && !current && !error);
  const unreadCount = result?.viewer === viewer ? result.unreadCount : 0;
  const total = current?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const reload = () => setRetry((value) => value + 1);
  const changeFilter = (next) => {
    if (next === filter) return;
    setFilter(next);
    setPage(1);
  };

  useEffect(() => {
    if (viewer == null) return;
    const controller = new AbortController();
    const load = async () => {
      try {
        const response = await getNotifications(
          {
            page,
            limit: PAGE_SIZE,
            ...(filter === "unread" ? { unreadOnly: true } : {}),
            ...(filter === "read" ? { readOnly: true } : {}),
          },
          { signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (response?.data?.success === false)
          throw new Error("Notifications request failed");
        const data = readNotificationPage(response);
        const last = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
        if (page > last) {
          setPage(last);
          return;
        }
        setFailure(null);
        setResult({ ...data, scope, viewer });
        publishNotificationChange(viewer, {
          kind: "snapshot",
          source: "page",
          unreadCount: data.unreadCount,
          ...(filter === "all" && page === 1
            ? { rows: data.rows.slice(0, 10) }
            : {}),
        });
      } catch (err) {
        if (controller.signal.aborted) return;
        logger.error("Failed to fetch notifications:", err);
        setFailure({
          scope,
          message: "Failed to load notifications. Please try again.",
        });
      }
    };
    load();
    return () => controller.abort();
  }, [viewer, filter, page, scope]);

  useEffect(() => {
    // Real-time notifications received by AuthProvider may update the global
    // count while this page stays mounted. Ignore this page's own mutations.
    const changed = (event) => {
      if (
        event.detail?.viewer === String(viewer) &&
        event.detail?.source !== "page"
      )
        reload();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, changed);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, changed);
  }, [viewer]);

  const runMutation = async (key, execute, change, message) => {
    if (viewer == null || ownerRef.current !== viewer) return;
    const request = JSON.stringify([viewer, key]);
    if (pendingRef.current.has(request)) return;
    pendingRef.current.add(request);
    setPendingKeys(new Set(pendingRef.current));
    try {
      const response = await execute();
      if (response?.data?.success !== true)
        throw new Error("Action not confirmed");
      if (ownerRef.current !== viewer) return;
      const confirmed = { ...change, source: "page" };
      if (Number.isInteger(response.data?.unreadCount))
        confirmed.unreadCount = response.data.unreadCount;
      if (Number.isInteger(response.data?.count))
        confirmed.count = response.data.count;
      publishNotificationChange(viewer, confirmed);
      if (change.kind === "clear") setPage(1);
      reload();
    } catch (err) {
      if (ownerRef.current === viewer) {
        logger.error(message, err);
        toast.error(message);
      }
    } finally {
      pendingRef.current.delete(request);
      setPendingKeys(new Set(pendingRef.current));
    }
  };

  const markAsRead = (notification) => {
    const id = notificationId(notification);
    if (id == null || notificationIsRead(notification)) return;
    void runMutation(
      `read:${id}`,
      () => markNotificationRead(id),
      { kind: "read", id, wasUnread: true },
      "Failed to update notification",
    );
  };

  const handleNotificationClick = (notification) => {
    markAsRead(notification);
    openNotificationTarget(navigate, notificationTarget(notification));
  };
  const markAllAsRead = () =>
    runMutation(
      "all",
      markAllNotificationsRead,
      { kind: "read-all" },
      "Failed to mark all as read",
    );
  const handleDeleteNotification = (notification) => {
    const id = notificationId(notification);
    if (id == null) return;
    return runMutation(
      `delete:${id}`,
      () => deleteNotification(id),
      { kind: "delete", id, wasUnread: !notificationIsRead(notification) },
      "Failed to delete notification",
    );
  };
  const clearAll = async () => {
    const ok = await confirm({
      title: "Clear all notifications?",
      message: "Are you sure you want to clear all notifications?",
      danger: true,
    });
    if (ok && ownerRef.current === viewer) {
      await runMutation(
        "clear",
        clearAllNotifications,
        { kind: "clear" },
        "Failed to clear notifications",
      );
    }
  };

  const getTimeAgo = (dateString) => {
    if (!dateString) return "Recently";
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMs / (1000 * 60 * 60));
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

    if (diffMins < 60) return `${diffMins} min ago`;
    if (diffHours < 24)
      return `${diffHours} hour${diffHours > 1 ? "s" : ""} ago`;
    if (diffDays < 7) return `${diffDays} day${diffDays > 1 ? "s" : ""} ago`;
    return date.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  };

  const getIcon = (type) => {
    switch (type) {
      case "test":
      case "test_reminder":
      case "test_scheduled":
      case "live_test_starting":
        return <BookOpen className="w-5 h-5" />;
      case "result":
      case "result_declared":
      case "test_result":
        return <Trophy className="w-5 h-5" />;
      case "offer":
        return <Gift className="w-5 h-5" />;
      case "promo":
        return <Gift className="w-5 h-5" />;
      case "report":
        return <Trophy className="w-5 h-5" />;
      case "content":
        return <BookOpen className="w-5 h-5" />;
      case "achievement":
        return <Trophy className="w-5 h-5" />;
      case "news":
        return <Bell className="w-5 h-5" />;
      case "reminder":
        return <AlertCircle className="w-5 h-5" />;
      default:
        return <Bell className="w-5 h-5" />;
    }
  };

  const getIconColor = (type) => {
    switch (type) {
      case "test":
      case "test_reminder":
      case "test_scheduled":
      case "live_test_starting":
        return "bg-blue-100 text-blue-600 dark:bg-blue-900 dark:text-blue-300";
      case "result":
      case "result_declared":
      case "test_result":
        return "bg-green-100 text-green-600 dark:bg-green-900 dark:text-green-300";
      case "offer":
      case "promo":
        return "bg-purple-100 text-purple-600 dark:bg-purple-900 dark:text-purple-300";
      case "report":
        return "bg-indigo-100 text-indigo-600 dark:bg-indigo-900 dark:text-indigo-300";
      case "content":
        return "bg-orange-100 text-orange-600 dark:bg-orange-900 dark:text-orange-300";
      case "achievement":
        return "bg-yellow-100 text-yellow-600 dark:bg-yellow-900 dark:text-yellow-300";
      case "news":
        return "bg-cyan-100 text-cyan-600 dark:bg-cyan-900 dark:text-cyan-300";
      case "reminder":
        return "bg-red-100 text-red-600 dark:bg-red-900 dark:text-red-300";
      default:
        return "bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300";
    }
  };

  const filteredNotifications = notifications.filter((n) =>
    filter === "unread"
      ? !notificationIsRead(n)
      : filter === "read"
        ? notificationIsRead(n)
        : true,
  );
  const mutationPending = [...pendingKeys].some(
    (key) => JSON.parse(key)[0] === viewer,
  );

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-8">
      {ConfirmDialog}
      <div className="container mx-auto px-4 max-w-4xl">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
          <div>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white flex items-center gap-3">
              <Bell className="w-8 h-8 text-brand-start" />
              Notifications
              {unreadCount > 0 && (
                <span className="bg-red-500 text-white text-sm px-3 py-1 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </h1>
            <p className="text-gray-600 dark:text-gray-400 mt-1">
              Stay updated with your test results, new content, and offers
            </p>
          </div>
          <div className="flex gap-2">
            <button
              onClick={markAllAsRead}
              disabled={unreadCount === 0 || mutationPending || loading}
              className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              <CheckCheck className="w-4 h-4" />
              Mark all read
            </button>
            <button
              onClick={clearAll}
              disabled={
                mutationPending || loading || (filter === "all" && total === 0)
              }
              className="flex items-center gap-2 px-4 py-2 bg-white dark:bg-gray-800 text-red-600 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50 disabled:cursor-not-allowed transition"
            >
              <Trash2 className="w-4 h-4" />
              Clear all
            </button>
          </div>
        </div>

        {/* Error Message */}
        {error && (
          <div className="mb-6 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl flex items-center gap-3">
            <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400" />
            <p className="text-red-700 dark:text-red-300">{error}</p>
            <button
              onClick={reload}
              className="ml-auto text-sm text-red-600 dark:text-red-400 hover:underline"
            >
              Retry
            </button>
          </div>
        )}

        {/* Filter Tabs */}
        <div className="flex gap-2 mb-6 bg-white dark:bg-gray-800 p-2 rounded-xl">
          <button
            onClick={() => changeFilter("all")}
            className={`flex-1 px-4 py-2 rounded-lg font-medium transition ${
              filter === "all"
                ? "bg-brand-start text-white"
                : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
            }`}
          >
            {filter === "all" && current ? `All (${total})` : "All"}
          </button>
          <button
            onClick={() => changeFilter("unread")}
            className={`flex-1 px-4 py-2 rounded-lg font-medium transition ${
              filter === "unread"
                ? "bg-brand-start text-white"
                : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
            }`}
          >
            Unread ({unreadCount})
          </button>
          <button
            onClick={() => changeFilter("read")}
            className={`flex-1 px-4 py-2 rounded-lg font-medium transition ${
              filter === "read"
                ? "bg-brand-start text-white"
                : "text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
            }`}
          >
            {current && filter === "all"
              ? `Read (${Math.max(0, total - unreadCount)})`
              : current && filter === "read"
                ? `Read (${total})`
                : "Read"}
          </button>
        </div>

        {/* Notifications List */}
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="bg-white dark:bg-gray-800 p-6 rounded-xl animate-pulse"
              >
                <div className="flex gap-4">
                  <div className="w-12 h-12 bg-gray-200 dark:bg-gray-700 rounded-full"></div>
                  <div className="flex-1">
                    <div className="h-5 bg-gray-200 dark:bg-gray-700 rounded w-1/3 mb-2"></div>
                    <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-2/3 mb-2"></div>
                    <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/4"></div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : filteredNotifications.length === 0 ? (
          <div className="text-center py-8 bg-white dark:bg-gray-800 rounded-xl">
            <Bell className="w-16 h-16 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
              No notifications
            </h2>
            <p className="text-gray-500 dark:text-gray-400">
              {filter === "unread"
                ? "You have read all your notifications"
                : filter === "read"
                  ? "No read notifications yet"
                  : "You are all caught up!"}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredNotifications.map((notification) => {
              const targetUrl = notificationTarget(notification);
              const isUnread = !notificationIsRead(notification);
              const canOpen = Boolean(targetUrl || isUnread);

              return (
                <div
                  key={notification._id || notification.id}
                  onClick={
                    canOpen
                      ? () => handleNotificationClick(notification)
                      : undefined
                  }
                  role={canOpen ? "button" : "article"}
                  tabIndex={canOpen ? 0 : undefined}
                  aria-label={
                    canOpen
                      ? `${targetUrl ? "Open notification" : "Mark notification read"}: ${notification.title || "Notification"}`
                      : undefined
                  }
                  onKeyDown={
                    canOpen
                      ? (e) => {
                          // Ignore keys that originate from the nested action buttons.
                          if (e.target !== e.currentTarget) return;
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            handleNotificationClick(notification);
                          }
                        }
                      : undefined
                  }
                  className={`w-full text-left bg-white dark:bg-gray-800 p-4 md:p-6 rounded-2xl transition-all duration-200 border border-gray-100 dark:border-gray-700/60 group outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-inset ${
                    targetUrl
                      ? "cursor-pointer hover:shadow-lg hover:border-brand-start/40 hover:-translate-y-0.5"
                      : "hover:shadow-md"
                  } ${
                    isUnread
                      ? "border-l-4 border-l-brand-start bg-indigo-50/20 dark:bg-indigo-950/10 shadow-xs"
                      : ""
                  }`}
                >
                  <div className="flex gap-4">
                    <div
                      className={`w-12 h-12 rounded-2xl flex items-center justify-center flex-shrink-0 shadow-2xs ${getIconColor(notification.type)}`}
                    >
                      {getIcon(notification.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h3
                              className={`font-bold text-base md:text-lg truncate group-hover:text-brand-start transition-colors ${
                                isUnread
                                  ? "text-gray-900 dark:text-white"
                                  : "text-gray-700 dark:text-gray-300"
                              }`}
                            >
                              {notification.title}
                            </h3>
                            {isUnread && (
                              <span className="w-2.5 h-2.5 bg-brand-start rounded-full flex-shrink-0 animate-pulse" />
                            )}
                          </div>
                          <p className="text-gray-600 dark:text-gray-400 mt-1 text-sm leading-relaxed">
                            {notification.message}
                          </p>
                          <div className="flex items-center gap-4 mt-3 text-xs font-medium text-gray-400 dark:text-gray-500">
                            <span className="flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5" />
                              {getTimeAgo(notification.createdAt)}
                            </span>
                            {targetUrl && (
                              <span className="text-brand-start font-bold flex items-center gap-1 group-hover:underline">
                                {notification.type === "result" ||
                                notification.type === "test_result" ||
                                /\/result(\?|$)/.test(targetUrl)
                                  ? "View Result & Analysis →"
                                  : "View Details →"}
                              </span>
                            )}
                          </div>
                        </div>
                        <div
                          className="flex items-center gap-1 flex-shrink-0"
                          role="presentation"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isUnread && (
                            <button
                              type="button"
                              aria-label="Mark notification as read"
                              disabled={mutationPending}
                              onClick={() => markAsRead(notification)}
                              className="p-2 text-gray-400 hover:text-brand-start hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl transition"
                              title="Mark as read"
                            >
                              <Check className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label="Delete notification"
                            disabled={mutationPending}
                            onClick={() =>
                              handleDeleteNotification(notification)
                            }
                            className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition"
                            title="Delete"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {current && pageCount > 1 && (
          <nav
            aria-label="Notification pages"
            className="mt-6 flex items-center justify-center gap-3 text-sm"
          >
            <button
              type="button"
              disabled={page === 1 || mutationPending}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-2 rounded-lg border disabled:opacity-50"
            >
              Previous
            </button>
            <span role="status">
              {page} of {pageCount} pages · {total} notifications
            </span>
            <button
              type="button"
              disabled={page >= pageCount || mutationPending}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-2 rounded-lg border disabled:opacity-50"
            >
              Next
            </button>
          </nav>
        )}

        {/* Notification Settings Info */}
        <div className="mt-8 p-6 bg-white dark:bg-gray-800 rounded-xl">
          <h3 className="font-semibold text-gray-900 dark:text-white mb-3">
            Notification Settings
          </h3>
          <p className="text-gray-600 dark:text-gray-400 text-sm mb-4">
            Manage how you receive notifications. You can configure your
            preferences in Settings.
          </p>
          <Link
            to="/profile"
            className="inline-flex items-center gap-2 px-4 py-2 bg-brand-start text-white rounded-lg hover:opacity-90 transition"
          >
            <Filter className="w-4 h-4" />
            Configure Notifications
          </Link>
        </div>
      </div>
    </div>
  );
}
