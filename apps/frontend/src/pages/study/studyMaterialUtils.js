const normalizeText = (value = "") =>
  String(value ?? "")
    .trim()
    .toLowerCase();

export function resolveChapterIndex(
  chapters = [],
  chapter,
  fallbackIndex = -1,
) {
  if (!Array.isArray(chapters) || !chapter) return fallbackIndex;

  const targetIdentifiers = [chapter.slug, chapter._id, chapter.id]
    .filter((value) => value !== undefined && value !== null && value !== "")
    .map(String);

  if (targetIdentifiers.length > 0) {
    const matchedIndex = chapters.findIndex((item) => {
      const itemIdentifiers = [item?.slug, item?._id, item?.id]
        .filter(
          (value) => value !== undefined && value !== null && value !== "",
        )
        .map(String);

      return itemIdentifiers.some((identifier) =>
        targetIdentifiers.includes(identifier),
      );
    });

    if (matchedIndex !== -1) return matchedIndex;
  }

  const targetTitle = normalizeText(chapter.title || chapter.name);
  if (targetTitle) {
    const matchedIndex = chapters.findIndex(
      (item) => normalizeText(item?.title || item?.name) === targetTitle,
    );
    if (matchedIndex !== -1) return matchedIndex;
  }

  return fallbackIndex;
}

export function getChapterIdentifier(
  chapter,
  chapters = [],
  fallbackIndex = -1,
) {
  const explicitIdentifier = chapter?.slug || chapter?._id || chapter?.id;
  if (
    explicitIdentifier !== undefined &&
    explicitIdentifier !== null &&
    explicitIdentifier !== ""
  ) {
    return explicitIdentifier;
  }

  const resolvedIndex = resolveChapterIndex(chapters, chapter, fallbackIndex);
  return resolvedIndex >= 0 ? resolvedIndex : fallbackIndex;
}

export function getChapterPath(
  subjectId,
  chapter,
  chapters = [],
  fallbackIndex = -1,
) {
  return `/study/${subjectId}/${getChapterIdentifier(chapter, chapters, fallbackIndex)}`;
}

// Resolve explicit chapter IDs/slugs across the entire subject BEFORE considering
// legacy zero-based positional links. Previously an earlier chapter at index 2
// could shadow a real chapter with id "2", and each candidate rescanned the list.
export function findChapterIndex(chapters, identifier) {
  if (!Array.isArray(chapters) || identifier == null) return -1;
  const target = String(identifier);
  const exact = chapters.findIndex((chapter) =>
    [chapter?.slug, chapter?._id, chapter?.id].some(
      (value) => value != null && value !== "" && String(value) === target,
    ),
  );
  if (exact >= 0) return exact;
  if (!/^(0|[1-9]\d*)$/.test(target)) return -1;
  const index = Number(target);
  return Number.isSafeInteger(index) && index < chapters.length ? index : -1;
}

export function readStudyStorage(key) {
  if (!key) return null;
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStudyStorage(key, value) {
  if (!key) return;
  try {
    localStorage.setItem(key, value);
  } catch {
    // Browsers may deny persistence; study content and reading remain usable.
  }
}

export function matchesChapterIdentifier(
  chapter,
  targetIdentifier,
  chapters = [],
  fallbackIndex = -1,
) {
  const normalizedTarget = String(targetIdentifier);
  const resolvedIndex = resolveChapterIndex(chapters, chapter, fallbackIndex);

  return [
    chapter?.slug,
    chapter?._id,
    chapter?.id,
    resolvedIndex >= 0 ? resolvedIndex : null,
  ]
    .filter((value) => value !== undefined && value !== null && value !== "")
    .map(String)
    .includes(normalizedTarget);
}

// Build a human-readable video URL: /videos/<subjectSlug>/<chapterSlug>/<videoSlugOrId>
// Falls back to /videos/<videoSlugOrId> when slugs are unavailable.
export function getVideoUrl(video = {}) {
  const videoIdentifier = video.slug || video.publicId || video._id || video.id;
  const subjectSlug = video.subjectSlug;
  const chapterSlug = video.chapterSlug;

  if (
    subjectSlug &&
    chapterSlug &&
    videoIdentifier !== null &&
    videoIdentifier !== undefined
  ) {
    return `/videos/${encodeURIComponent(subjectSlug)}/${encodeURIComponent(chapterSlug)}/${encodeURIComponent(String(videoIdentifier))}`;
  }
  if (videoIdentifier !== null && videoIdentifier !== undefined) {
    return `/videos/${encodeURIComponent(String(videoIdentifier))}`;
  }
  return "/videos";
}

// ── Persistent Study Progress Tracker ────────────────────────
import { getAccountStorageKey } from "../../shared/lib/accountStorage";

export const STUDY_PROGRESS_KEY = "trstprep_study_progress";

export function getStudyProgressMap(accountId) {
  try {
    const raw = localStorage.getItem(
      accountId
        ? getAccountStorageKey(STUDY_PROGRESS_KEY, { id: accountId })
        : STUDY_PROGRESS_KEY,
    );
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed
      : {};
  } catch {
    return {};
  }
}

export function saveStudyProgress(subjectKey, data = {}, accountId) {
  if (!subjectKey) return;
  try {
    const map = getStudyProgressMap(accountId);
    const key = String(subjectKey);
    const existing = map[key] || {};
    map[key] = {
      ...existing,
      ...data,
      updatedAt: Date.now(),
    };
    localStorage.setItem(
      accountId
        ? getAccountStorageKey(STUDY_PROGRESS_KEY, { id: accountId })
        : STUDY_PROGRESS_KEY,
      JSON.stringify(map),
    );
  } catch {}
}

export function recordChapterVisit(
  subjectIdOrSlug,
  chapterIdOrSlug,
  meta = {},
  accountId,
) {
  if (!subjectIdOrSlug) return;
  try {
    const map = getStudyProgressMap(accountId);
    const key = String(subjectIdOrSlug);
    const prev = map[key] || { completedChapters: [] };
    const completedSet = new Set(prev.completedChapters || []);
    if (meta.isCompleted && chapterIdOrSlug) {
      completedSet.add(String(chapterIdOrSlug));
    }

    map[key] = {
      ...prev,
      ...meta,
      subjectKey: key,
      lastChapterId: chapterIdOrSlug || prev.lastChapterId,
      lastChapterTitle: meta.chapterTitle || prev.lastChapterTitle,
      lastChapterSlug: meta.chapterSlug || prev.lastChapterSlug,
      completedChapters: Array.from(completedSet),
      updatedAt: Date.now(),
    };
    localStorage.setItem(
      accountId
        ? getAccountStorageKey(STUDY_PROGRESS_KEY, { id: accountId })
        : STUDY_PROGRESS_KEY,
      JSON.stringify(map),
    );
  } catch {}
}

export function formatTimeAgo(timestamp) {
  if (!timestamp) return "Recently";
  const diff = Date.now() - Number(timestamp);
  if (isNaN(diff) || diff < 0) return "Recently";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "Yesterday";
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

// Display counts from concrete chapter listings, never orphaned aggregate fields.
export function getStudyResourceCount(value) {
  if (Array.isArray(value)) return value.filter(Boolean).length;
  const count = Number(value);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

export function getChapterResources(chapter, kind, subjectLocked = false) {
  const options = {
    video: [chapter?.videosList, chapter?.videos],
    pdf: [chapter?.pdfsList, chapter?.pdfs],
    test: [chapter?.testsList, chapter?.tests],
  };
  const list = options[kind]?.find(Array.isArray) ?? [];
  return list.filter((item) => {
    if (
      !item ||
      typeof item !== "object" ||
      item.isActive === false ||
      item.is_active === false ||
      item.isDeleted ||
      item.is_deleted
    )
      return false;
    if (kind === "test")
      return Boolean(
        item.slug ?? item.publicId ?? item.testId ?? item._id ?? item.id,
      );
    const source =
      kind === "pdf"
        ? item.pdfUrl || item.pdf_url || item.url
        : item.videoUrl ||
          item.video_url ||
          item.url ||
          item.fortspyId ||
          item.fortspy_id;
    if (typeof source === "string" ? source.trim() : source) return true;
    // The API intentionally strips sources from entitled-only assets for free users.
    const locked =
      item.isLocked ||
      item.requiresPro ||
      item.isPro ||
      item.is_pro ||
      subjectLocked;
    return Boolean(locked && (item.publicId || item.id || item._id));
  });
}
