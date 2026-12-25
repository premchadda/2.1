import { withResultAttempt } from "./resultNavigation.js";

export const notificationId = (notification) =>
  notification?.id ?? notification?._id;
export const notificationIsRead = (notification) =>
  Boolean(notification?.isRead || notification?.read || notification?.is_read);

export function readNotificationPage(response) {
  const payload = response?.data || {};
  const rows = Array.isArray(payload.data) ? payload.data : [];
  const count = (value, fallback) =>
    value !== null &&
    value !== undefined &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) >= 0
      ? Number(value)
      : fallback;
  return {
    rows,
    unreadCount: count(
      payload.unreadCount,
      rows.filter((n) => !notificationIsRead(n)).length,
    ),
    total: count(payload.pagination?.total, rows.length),
  };
}

const segment = (value) =>
  typeof value === "string" || typeof value === "number"
    ? String(value).trim() && encodeURIComponent(String(value))
    : "";
const isResultType = (type) =>
  ["result", "result_declared", "test_result"].includes(type);

function safeTarget(value, origin) {
  if (typeof value !== "string") return null;
  const target = value.trim();
  if (
    !target ||
    Array.from(target).some(
      (char) =>
        char === "\\" || char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) ||
    target.startsWith("//")
  )
    return null;
  if (target.startsWith("#")) return target;
  if (target.startsWith("/")) return target;
  if (!/^https?:\/\//i.test(target)) return null;
  try {
    const url = new URL(target);
    if (url.username || url.password) return null;
    return url.origin === origin
      ? url.pathname + url.search + url.hash
      : url.href;
  } catch {
    return null;
  }
}

export function notificationTarget(
  notification,
  origin = globalThis.location?.origin,
) {
  if (!notification) return null;
  const metadata =
    notification.metadata && typeof notification.metadata === "object"
      ? notification.metadata
      : {};
  const explicit = [
    notification.link,
    notification.linkUrl,
    notification.link_url,
    notification.actionUrl,
    notification.action_url,
    metadata.link,
    metadata.actionUrl,
    metadata.resultUrl,
  ]
    .map((value) => safeTarget(value, origin))
    .find(Boolean);
  const type = String(
    metadata.notificationType || notification.type || "",
  ).toLowerCase();
  if (explicit) {
    // Upcoming standard tests must go through instructions/start, not the
    // resume-only direct attempt screen. Existing live/external routes stay intact.
    if (
      ["mock_reminder", "test_reminder"].includes(type) &&
      /^\/[^/?#]+\/tests\/[^/?#]+$/.test(explicit) &&
      !explicit.startsWith("/quizzes/")
    )
      return explicit + "/instructions";
    return explicit;
  }
  const test = segment(
    metadata.testId ??
      metadata.test_id ??
      notification.testId ??
      notification.test_id,
  );
  const series = segment(
    metadata.seriesSlug ?? metadata.series_slug ?? notification.seriesSlug,
  );
  const attempt =
    metadata.attemptId ?? metadata.attempt_id ?? notification.attemptId;
  if (isResultType(type)) {
    // Without the precise identifiers, don't guess a series or open the latest
    // unrelated result. The learner can select their actual attempt in history.
    if (
      !test ||
      !series ||
      !attempt ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(String(attempt))
    )
      return "/attempted-tests";
    return withResultAttempt(`/${series}/tests/${test}/result`, attempt);
  }
  if (type === "discussion") {
    const question = segment(metadata.questionId ?? metadata.question_id);
    if (question) return `/discussions/${question}`;
  }
  if (
    ["test", "mock_reminder", "test_reminder", "test_scheduled"].includes(
      type,
    ) &&
    test &&
    series
  ) {
    return `/${series}/tests/${test}/instructions`;
  }
  return null;
}

export function openNotificationTarget(navigate, target) {
  if (!target) return;
  // Explicit HTTP(S) links are a supported admin feature. Open them only after
  // a deliberate learner click and without giving the destination an opener.
  if (/^https?:\/\//i.test(target))
    window.open(target, "_blank", "noopener,noreferrer");
  else navigate(target);
}

export const NOTIFICATIONS_CHANGED = "trstprep:notifications-changed";

export function publishNotificationChange(viewer, change) {
  if (viewer == null || typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(NOTIFICATIONS_CHANGED, {
      detail: { viewer: String(viewer), ...change },
    }),
  );
}
