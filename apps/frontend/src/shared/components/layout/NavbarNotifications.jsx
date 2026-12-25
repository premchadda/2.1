import { useState, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { useNavigate, useLocation } from "react-router-dom";
import { Bell } from "lucide-react";
import { useAuth } from "../../providers/AuthContext";
import {
  notificationId,
  notificationIsRead,
  notificationTarget,
  openNotificationTarget,
  readNotificationPage,
  publishNotificationChange,
  NOTIFICATIONS_CHANGED,
} from "../../utils/notificationState.js";
import {
  markNotificationRead,
  markAllNotificationsRead,
  apiClient,
  isCancel,
} from "../../lib/dataService";

/**
 * An account-scoped notification preview. The API returns the global unread
 * count even though this menu intentionally displays only ten recent rows.
 */
export default function NavbarNotifications() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const onNotificationsPage = pathname.replace(/\/$/, "") === "/notifications";
  const { user } = useAuth();
  const userId = user?.id ?? user?._id ?? null;
  const ownerRef = useRef(userId);
  ownerRef.current = userId;
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const notifRef = useRef(null);
  const triggerRef = useRef(null);
  const pendingRef = useRef(new Set());
  const lastFetchRef = useRef(0);
  const notifications = preview?.viewer === userId ? preview.rows : [];
  const unreadCount = preview?.viewer === userId ? preview.unreadCount : 0;

  useEffect(() => {
    if (userId == null || onNotificationsPage) return;
    const controller = new AbortController();
    const fetchNotifications = async () => {
      lastFetchRef.current = Date.now();
      try {
        const response = await apiClient.get("/api/notifications", {
          params: { limit: 10 },
          signal: controller.signal,
        });
        if (controller.signal.aborted || ownerRef.current !== userId) return;
        setPreview({ viewer: userId, ...readNotificationPage(response) });
        lastFetchRef.current = Date.now();
      } catch (error) {
        if (
          controller.signal.aborted ||
          isCancel?.(error) ||
          error?.name === "AbortError" ||
          error?.name === "CanceledError" ||
          error?.code === "ERR_CANCELED"
        )
          return;
        if (ownerRef.current === userId) lastFetchRef.current = 0;
        logger.error("Failed to fetch notifications:", error);
      }
    };
    fetchNotifications();
    return () => controller.abort();
  }, [userId, refresh, onNotificationsPage]);

  useEffect(() => {
    setIsNotifOpen(false);
  }, [userId]);

  useEffect(() => {
    const changed = (event) => {
      const change = event.detail;
      if (!change || change.viewer !== String(userId)) return;
      if (change.kind === "snapshot") {
        setPreview((prev) => ({
          viewer: userId,
          rows: Array.isArray(change.rows)
            ? change.rows
            : prev?.viewer === userId
              ? prev.rows
              : [],
          unreadCount: change.unreadCount,
        }));
        lastFetchRef.current = Date.now();
        return;
      }
      if (
        change.kind === "new" ||
        (change.kind === "delete" && !onNotificationsPage)
      ) {
        // The center already fetches and broadcasts the authoritative snapshot.
        if (!onNotificationsPage) setRefresh((n) => n + 1);
        return;
      }
      setPreview((prev) => {
        if (prev?.viewer !== userId) return prev;
        if (change.kind === "delete")
          return {
            ...prev,
            rows: prev.rows.filter(
              (n) => String(notificationId(n)) !== String(change.id),
            ),
            unreadCount: Number.isInteger(change.unreadCount)
              ? change.unreadCount
              : Math.max(0, prev.unreadCount - (change.wasUnread ? 1 : 0)),
          };
        if (change.kind === "clear")
          return { ...prev, rows: [], unreadCount: 0 };
        const readAll = change.kind === "read-all";
        const rows = prev.rows.map((n) =>
          readAll || String(notificationId(n)) === String(change.id)
            ? { ...n, read: true, isRead: true }
            : n,
        );
        const delta =
          change.kind === "read" && change.wasUnread && change.count !== 0
            ? 1
            : 0;
        const count = Number.isInteger(change.unreadCount)
          ? change.unreadCount
          : readAll
            ? 0
            : Math.max(0, prev.unreadCount - delta);
        return { ...prev, rows, unreadCount: count };
      });
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, changed);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, changed);
  }, [userId, onNotificationsPage]);

  useEffect(() => {
    if (!isNotifOpen) return;
    const handleClickOutside = (e) => {
      if (notifRef.current && !notifRef.current.contains(e.target))
        setIsNotifOpen(false);
    };
    const handleEscape = (e) => {
      if (
        e.key === "Escape" &&
        notifRef.current?.contains(document.activeElement)
      ) {
        e.preventDefault();
        setIsNotifOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("click", handleClickOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isNotifOpen]);

  const runMutation = async (key, execute, change) => {
    if (userId == null) return;
    const requestKey = JSON.stringify([userId, key]);
    if (pendingRef.current.has(requestKey)) return;
    pendingRef.current.add(requestKey);
    try {
      const response = await execute();
      if (response?.data?.success !== true)
        throw new Error("Action not confirmed");
      if (ownerRef.current !== userId) return;
      publishNotificationChange(userId, {
        ...change,
        source: "navbar",
        unreadCount: response.data?.unreadCount,
        count: response.data?.count,
      });
    } catch (error) {
      logger.error("Failed to update notification:", error);
    } finally {
      pendingRef.current.delete(requestKey);
    }
  };

  const handleNotifClick = (notif) => {
    const id = notificationId(notif);
    // Reading an already-read item must never decrement the global badge or
    // generate another write. Pending clicks on the same item are coalesced.
    if (id != null && !notificationIsRead(notif)) {
      void runMutation(`read:${id}`, () => markNotificationRead(id), {
        kind: "read",
        id,
        wasUnread: true,
      });
    }
    setIsNotifOpen(false);
    openNotificationTarget(navigate, notificationTarget(notif));
  };

  const markAllAsRead = () =>
    runMutation("all", markAllNotificationsRead, { kind: "read-all" });

  const getNotifColor = (type) => {
    switch (type) {
      case "test":
      case "test_reminder":
      case "test_scheduled":
      case "live_test_starting":
        return "bg-blue-100 text-blue-600";
      case "result":
      case "result_declared":
      case "test_result":
        return "bg-green-100 text-green-600";
      case "promo":
        return "bg-amber-100 text-amber-600";
      case "report":
        return "bg-purple-100 text-purple-600";
      default:
        return "bg-gray-100 text-gray-600";
    }
  };

  const getNotifIcon = (type) => {
    switch (type) {
      case "test":
      case "test_reminder":
      case "test_scheduled":
      case "live_test_starting":
        return "📝";
      case "result":
      case "result_declared":
      case "test_result":
        return "📊";
      case "promo":
        return "🎉";
      case "report":
        return "📈";
      default:
        return "🔔";
    }
  };

  return (
    <div className="relative" ref={notifRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (
            !isNotifOpen &&
            !onNotificationsPage &&
            userId != null &&
            Date.now() - lastFetchRef.current > 60_000
          ) {
            setRefresh((n) => n + 1);
          }
          setIsNotifOpen(!isNotifOpen);
        }}
        className="p-2 text-slate-600 hover:text-brand-start hover:bg-purple-50 dark:text-gray-300 dark:hover:text-brand-start dark:hover:bg-gray-800 rounded-full transition-all duration-200 hover:scale-110 active:scale-95 relative cursor-pointer"
        aria-label={`Notifications${unreadCount > 0 ? `, ${unreadCount} unread` : ""}`}
        aria-expanded={isNotifOpen}
        aria-haspopup="true"
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            className="absolute top-0.5 right-0.5 min-w-[18px] h-[18px] flex items-center justify-center bg-red-500 text-white text-[10px] font-bold rounded-full px-1 animate-pulse"
            aria-hidden="true"
          >
            {unreadCount}
          </span>
        )}
      </button>

      {/* Backdrop overlay for mobile to tap-outside and close */}
      {isNotifOpen && (
        <div
          className="fixed inset-0 bg-black/20 backdrop-blur-xs sm:hidden z-40"
          onClick={() => setIsNotifOpen(false)}
          aria-hidden="true"
        />
      )}

      {isNotifOpen && (
        <div className="fixed inset-x-3 top-16 sm:absolute sm:inset-auto sm:right-0 sm:top-full sm:mt-2 w-auto sm:w-96 max-w-none bg-white rounded-2xl shadow-2xl border border-gray-100 overflow-hidden z-50 dark:bg-gray-800 dark:border-gray-700 animate-fade-in">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 dark:border-gray-700">
            <h3 className="font-bold text-gray-900 dark:text-white">
              Notifications
            </h3>
            {user && unreadCount > 0 && (
              <button
                type="button"
                onClick={markAllAsRead}
                className="text-xs font-medium text-brand-start hover:underline"
              >
                Mark all as read
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto">
            {!user ? (
              <div className="py-8 px-4 text-center">
                <div className="w-12 h-12 rounded-2xl bg-purple-50 dark:bg-purple-950/40 text-brand-start flex items-center justify-center mx-auto mb-3">
                  <Bell className="w-6 h-6" aria-hidden="true" />
                </div>
                <h4 className="text-sm font-semibold text-gray-800 dark:text-gray-200">
                  Stay Updated
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-4 max-w-xs mx-auto">
                  Sign in to receive alerts about upcoming tests, live events,
                  and results.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setIsNotifOpen(false);
                    navigate("/login");
                  }}
                  className="px-4 py-2 bg-gradient-to-r from-brand-start to-brand-end text-white text-xs font-semibold rounded-xl shadow-md hover:shadow-glow transition active:scale-95"
                >
                  Sign In
                </button>
              </div>
            ) : notifications.length > 0 ? (
              notifications.map((notif) => {
                const canOpen = Boolean(
                  notificationTarget(notif) || !notificationIsRead(notif),
                );
                return (
                  <div
                    key={notif.id || notif._id}
                    onClick={
                      canOpen ? () => handleNotifClick(notif) : undefined
                    }
                    role={canOpen ? "button" : "article"}
                    tabIndex={canOpen ? 0 : undefined}
                    onKeyDown={
                      canOpen
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleNotifClick(notif);
                            }
                          }
                        : undefined
                    }
                    className={`flex items-start gap-3 px-4 py-3 hover:bg-gray-50 cursor-pointer transition border-b border-gray-50 last:border-0 dark:hover:bg-gray-700/50 dark:border-gray-700/50 group ${
                      !notificationIsRead(notif)
                        ? "bg-blue-50/50 dark:bg-blue-900/10"
                        : ""
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0 text-lg ${getNotifColor(notif.type)}`}
                      aria-hidden="true"
                    >
                      {getNotifIcon(notif.type)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p
                          title={notif.title}
                          className={`text-sm font-medium truncate group-hover:text-brand-start transition-colors ${!notificationIsRead(notif) ? "text-gray-900 dark:text-white font-semibold" : "text-gray-700 dark:text-gray-300"}`}
                        >
                          {notif.title}
                        </p>
                        {!notificationIsRead(notif) && (
                          <span
                            className="w-2 h-2 bg-blue-500 rounded-full flex-shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <p
                        className="text-xs text-gray-500 mt-0.5 line-clamp-2 dark:text-gray-400"
                        title={notif.message}
                      >
                        {notif.message}
                      </p>
                      <p className="text-[10px] text-gray-400 mt-1 dark:text-gray-500">
                        {notif.time}
                      </p>
                    </div>
                  </div>
                );
              })
            ) : (
              <div className="py-8 text-center">
                <Bell
                  className="w-8 h-8 text-gray-300 mx-auto mb-2"
                  aria-hidden="true"
                />
                <p className="text-sm text-gray-500">No notifications yet</p>
              </div>
            )}
          </div>

          {user && (
            <div className="border-t border-gray-100 dark:border-gray-700">
              <button
                type="button"
                onClick={() => {
                  setIsNotifOpen(false);
                  navigate("/notifications");
                }}
                className="w-full px-4 py-2.5 text-sm font-medium text-brand-start hover:bg-gray-50 transition dark:hover:bg-gray-700"
              >
                View all notifications
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
