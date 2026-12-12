import { useState, useEffect, useRef, useMemo } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  X,
  BookOpen,
  Clock,
  User,
  Calendar,
  Share2,
  Bookmark,
  Check,
} from "lucide-react";
import sanitizeHtml from "../../lib/sanitizeHtml";
import { apiClient } from "../../lib/dataService";
import { toast } from "react-hot-toast";
import { getErrorStatus } from "../../lib/apiClient.js";

export default function ContentReader({ isOpen, onClose, contentData }) {
  const [isBookmarked, setIsBookmarked] = useState(false);
  const [_bookmarkId, setBookmarkId] = useState(null);
  const [bookmarkLoading, setBookmarkLoading] = useState(false);
  const [shareSuccess, setShareSuccess] = useState(false);
  const shareTimerRef = useRef(null);
  const dialogRef = useRef(null);
  const bookmarkItemType = contentData?.itemType || "study-material";

  useEffect(() => {
    return () => {
      if (shareTimerRef.current) clearTimeout(shareTimerRef.current);
    };
  }, []);

  // ESC to close + focus trap
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") {
        onClose?.();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll(
          'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    // Focus first focusable on open
    const t = setTimeout(() => {
      if (dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll(
          'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable[0]) focusable[0].focus();
      }
    }, 0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      clearTimeout(t);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);
  // Memoize the sanitized content — DOMPurify is expensive and was previously
  // re-computed on every parent re-render even when contentData didn't change.
  const safeContent = useMemo(
    () =>
      sanitizeHtml(
        contentData?.content ||
          contentData?.body ||
          contentData?.htmlContent ||
          "",
      ),
    [contentData?.content, contentData?.body, contentData?.htmlContent],
  );

  useEffect(() => {
    if (isOpen && contentData?.id) {
      checkBookmarkStatus();
    }
  }, [isOpen, contentData?.id, bookmarkItemType]);

  const checkBookmarkStatus = async () => {
    if (!contentData?.id) return;

    try {
      const { data } = await apiClient.get(
        `/api/bookmarks/check/${bookmarkItemType}/${contentData.id}`,
      );
      setIsBookmarked(Boolean(data?.isBookmarked));
      setBookmarkId(data?.bookmarkId || null);
    } catch (err) {
      if (getErrorStatus(err) !== 401) {
        logger.error("Failed to check bookmark status:", err);
      }
    }
  };

  const handleBookmark = async () => {
    if (!contentData?.id) return;

    try {
      setBookmarkLoading(true);
      const { data } = await apiClient.post("/api/bookmarks/toggle", {
        itemId: contentData.id,
        itemType: bookmarkItemType,
        title: contentData?.title,
      });

      setIsBookmarked(Boolean(data?.isBookmarked));
      setBookmarkId(data?.bookmarkId || null);
    } catch (err) {
      if (getErrorStatus(err) === 401) {
        toast.error("Please login to bookmark this content.");
      } else {
        logger.error("Bookmark toggle failed:", err);
      }
    } finally {
      setBookmarkLoading(false);
    }
  };

  const handleShare = () => {
    setShareSuccess(false);
    if (navigator.share) {
      navigator
        .share({
          title: contentData?.title,
          text: contentData?.excerpt || contentData?.description,
          url: window.location.href,
        })
        .catch((err) => logger.error("Share failed:", err));
    } else {
      // Fallback: copy URL to clipboard
      navigator.clipboard
        .writeText(window.location.href)
        .then(() => {
          setShareSuccess(true);
          shareTimerRef.current = setTimeout(
            () => setShareSuccess(false),
            3000,
          );
        })
        .catch((err) => logger.error("Copy failed:", err));
    }
  };

  if (!isOpen || typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={contentData?.title || "Study material reader"}
      className="fixed inset-0 z-[99999] overflow-y-auto overscroll-contain bg-gray-50 dark:bg-gray-900 animate-fade-in"
    >
      {/* Header */}
      <div className="sticky top-0 z-10 border-b border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-900">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-3 py-2 sm:px-5 sm:py-3">
          <button
            type="button"
            onClick={onClose}
            className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors"
            aria-label="Close reader"
          >
            <X
              className="w-5 h-5 text-gray-600 dark:text-gray-300"
              aria-hidden="true"
            />
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShare}
              className={`p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors ${shareSuccess ? "text-green-600" : "text-gray-600 dark:text-gray-300"}`}
              title={shareSuccess ? "Link copied!" : "Share"}
              aria-label={shareSuccess ? "Link copied" : "Share"}
            >
              {shareSuccess ? (
                <Check className="w-5 h-5" />
              ) : (
                <Share2 className="w-5 h-5" />
              )}
            </button>
            <button
              type="button"
              onClick={handleBookmark}
              disabled={bookmarkLoading}
              className={`p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors ${isBookmarked ? "text-brand-start" : "text-gray-600 dark:text-gray-300"}`}
              title={isBookmarked ? "Remove bookmark" : "Bookmark"}
              aria-label={isBookmarked ? "Remove bookmark" : "Bookmark"}
              aria-pressed={isBookmarked}
            >
              {bookmarkLoading ? (
                <div className="w-5 h-5 border-2 border-gray-300 border-t-brand-start rounded-full animate-spin" />
              ) : (
                <Bookmark className="w-5 h-5 fill-current" />
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="mx-auto min-w-0 max-w-3xl px-3 py-4 sm:px-5 sm:py-8">
        {/* Article Header */}
        <article className="overflow-hidden rounded-2xl border border-gray-100 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800">
          {/* Featured Image */}
          {contentData?.featuredImage && (
            <div className="aspect-[16/7] max-h-80 w-full bg-gray-100 dark:bg-gray-700">
              <img
                loading="lazy"
                decoding="async"
                src={contentData.featuredImage}
                alt={contentData.title}
                className="w-full h-full object-cover"
              />
            </div>
          )}

          <div className="min-w-0 p-4 sm:p-8">
            {/* Category Badge */}
            {contentData?.category && (
              <div className="mb-4">
                <span className="inline-flex items-center gap-1 px-3 py-1 bg-brand-light text-brand-start text-sm font-medium rounded-full">
                  <BookOpen className="w-3 h-3" />
                  {contentData.category}
                </span>
              </div>
            )}

            {/* Title */}
            <h1 className="mb-4 break-words text-xl font-bold text-gray-900 dark:text-white sm:mb-6 sm:text-3xl">
              {contentData?.title && String(contentData.title).trim() ? (
                contentData.title
              ) : (
                <span className="text-gray-400">Study Material</span>
              )}
            </h1>

            {/* Meta Information */}
            {(contentData?.author ||
              contentData?.date ||
              contentData?.readTime) && (
              <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-gray-200 pb-4 text-sm text-gray-600 dark:border-gray-700 dark:text-gray-300 sm:mb-6 sm:pb-5">
                {contentData?.author && (
                  <div className="flex items-center gap-2">
                    <User className="w-4 h-4" />
                    <span>{contentData.author}</span>
                  </div>
                )}
                {contentData?.date && (
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4" />
                    <span>
                      {new Date(contentData.date).toLocaleDateString()}
                    </span>
                  </div>
                )}
                {contentData?.readTime && (
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4" />
                    <span>{contentData.readTime} min read</span>
                  </div>
                )}
              </div>
            )}

            {/* Content Body */}
            <div
              className="prose prose-base mx-auto max-w-prose min-w-0 [overflow-wrap:anywhere] dark:prose-invert sm:prose-lg
                prose-p:leading-relaxed prose-img:h-auto prose-img:max-w-full prose-img:rounded-lg
                prose-pre:overflow-x-auto prose-pre:[overflow-wrap:normal]
                [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto
                [&_table]:[overflow-wrap:normal]"
              dangerouslySetInnerHTML={{
                __html: safeContent,
              }}
            />

            {/* Tags */}
            {contentData?.tags && contentData.tags.length > 0 && (
              <div className="mt-12 pt-8 border-t border-gray-200 dark:border-gray-700">
                <h2 className="text-sm font-semibold text-gray-900 dark:text-white mb-3">
                  Tags
                </h2>
                <div className="flex flex-wrap gap-2">
                  {contentData.tags.map((tag) => (
                    <span
                      key={
                        typeof tag === "string" ? tag : (tag?.id ?? tag?.title)
                      }
                      className="px-3 py-1 bg-gray-100 text-gray-700 text-sm rounded-full hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600 transition-colors cursor-pointer"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* Related Content */}
            {contentData?.related && contentData.related.length > 0 && (
              <div className="mt-12 pt-8 border-t border-gray-200 dark:border-gray-700">
                <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-4">
                  Related Content
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {contentData.related.map((item) => (
                    <div
                      key={item.id || item._id || item.title}
                      className="p-4 border border-gray-200 dark:border-gray-700 rounded-lg hover:border-brand-start transition-colors cursor-pointer"
                    >
                      <h4 className="font-semibold text-gray-900 dark:text-white mb-1">
                        {item.title}
                      </h4>
                      <p className="text-sm text-gray-600 dark:text-gray-300">
                        {item.excerpt}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </article>

        {/* Discussion Section */}
        {contentData?.allowComments && (
          <div className="mt-8 rounded-2xl border border-gray-100 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-800 sm:p-8">
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-6">
              Discussion
            </h3>
            <p className="text-gray-600 dark:text-gray-300 text-center py-8">
              Join the discussion
            </p>
            <div className="mt-4">
              <a
                href="/community"
                className="inline-flex items-center px-4 py-2 bg-brand-start text-white rounded-lg hover:bg-brand-end transition-colors"
              >
                View Discussion
              </a>
            </div>
          </div>
        )}
      </div>

      {/* Footer Spacing */}
      <div className="h-20"></div>
    </div>,
    document.body,
  );
}
