import { useEffect, useState } from "react";
import { useAuth } from "../../shared/providers/AuthContext";
import sanitizeHtml from "../../shared/lib/sanitizeHtml";

export function localDateKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseReaderDate(value, today = new Date()) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return today;
  const date = new Date(`${value}T12:00:00`);
  return !Number.isNaN(date.getTime()) &&
    localDateKey(date) === value &&
    value <= localDateKey(today)
    ? date
    : today;
}

export function useMobileReader() {
  const [mobile, setMobile] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth < 768 : false,
  );
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 767px)");
    if (!media) return;
    const update = (event) => setMobile(event.matches);
    update(media);
    if (media.addEventListener) {
      media.addEventListener("change", update);
      return () => media.removeEventListener("change", update);
    }
    media.addListener?.(update);
    return () => media.removeListener?.(update);
  }, []);
  return mobile;
}

// No current-affairs bookmark contract exists on the server. Store only public
// article pointers in an explicitly device-only list; isolate each account and
// never expose a previous account's list while authentication is resolving.
const STORAGE_EVENT = "trstprep:local-news-saved";
const storagePrefix = "trstprep.saved-news.v1:";
function readSavedNews(key) {
  if (!key) return [];
  try {
    const value = JSON.parse(window.localStorage.getItem(key) || "[]");
    return Array.isArray(value)
      ? value.filter(
          (entry) =>
            typeof entry?.id === "string" && typeof entry.title === "string",
        )
      : [];
  } catch {
    return [];
  }
}

export function useSavedNews(enabled = true) {
  const { user, authResolved, isAuthenticated } = useAuth();
  const userId = isAuthenticated ? (user?.id ?? user?._id) : null;
  const key =
    !enabled || authResolved === false || (isAuthenticated && userId == null)
      ? null
      : `${storagePrefix}${userId == null ? "guest" : `user:${userId}`}`;
  const [state, setState] = useState(() => ({
    key,
    entries: readSavedNews(key),
  }));
  const entries = state.key === key ? state.entries : readSavedNews(key);
  useEffect(() => {
    if (!key) return;
    const sync = (event) => {
      if (event?.key && event.key !== key) return;
      setState({ key, entries: readSavedNews(key) });
    };
    sync();
    window.addEventListener("storage", sync);
    window.addEventListener(STORAGE_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(STORAGE_EVENT, sync);
    };
  }, [key]);
  const isSaved = (id) => entries.some((entry) => entry.id === String(id));
  const toggle = (article) => {
    const rawId = article?.id ?? article?._id;
    if (!key || rawId == null) return false;
    const id = String(rawId);
    const current = readSavedNews(key);
    const next = current.some((entry) => entry.id === id)
      ? current.filter((entry) => entry.id !== id)
      : [{ id, title: String(article.title || "Current Affairs") }, ...current];
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
      setState({ key, entries: next });
      window.dispatchEvent(new Event(STORAGE_EVENT));
      return true;
    } catch {
      return false;
    }
  };
  return { entries, isSaved, toggle, available: Boolean(key) };
}

export function articlePlainText(value) {
  if (!value) return "";
  const element = document.createElement("template");
  element.innerHTML = sanitizeHtml(String(value)).replace(
    /<\/(?:p|div|li|h[1-6])>|<br\s*\/?>/gi,
    "$& ",
  );
  return element.content.textContent?.replace(/\s+/g, " ").trim() || "";
}

export async function shareNews(url, title) {
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title, url });
      return "shared";
    } catch (error) {
      if (error?.name === "AbortError") return "cancelled";
      // If native share is unavailable in the current context, use copy.
    }
  }
  if (typeof navigator.clipboard?.writeText === "function") {
    await navigator.clipboard.writeText(url);
    return "copied";
  }
  throw new Error("Sharing unavailable");
}
