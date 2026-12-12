import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpCircle,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import usePwaUpdate from "../../hooks/usePwaUpdate";
import { consumeJustUpdated, isUserEditing } from "../../lib/pwaUpdate";

// Auto-apply delay. The admin can cancel; a longer countdown than the student
// app leaves room to notice it while editing.
const AUTO_APPLY_SECONDS = 15;
// After "Later", re-offer instead of hiding the update for the whole session.
const SNOOZE_MS = 15 * 60 * 1000;
const CELEBRATION_MS = 6000;
// If the reload never happens, stop the overlay and allow a retry.
const APPLY_TIMEOUT_MS = 15000;

function useDocumentVisible() {
  const [visible, setVisible] = useState(
    () =>
      typeof document === "undefined" || document.visibilityState !== "hidden",
  );
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, []);
  return visible;
}

/**
 * Admin-panel update prompt.
 *
 * Detects a newly deployed admin build on the foreground update check,
 * animates in, auto-applies after a countdown unless the admin is typing /
 * a modal is open, and confirms the upgrade after the reload.
 */
export default function AdminPwaUpdatePrompt() {
  const { needRefresh, applyUpdate, cancelUpdate } = usePwaUpdate();
  const docVisible = useDocumentVisible();
  // Generic editors do not all expose a saved/dirty signal. Once any editor
  // is changed, require consent for this document rather than guessing a save.
  const editGeneration = useRef(0);
  const [hasEdited, setHasEdited] = useState(false);

  useEffect(() => {
    const rememberEdit = (event) => {
      if (
        event.target?.closest?.(
          'input:not([readonly]):not([disabled]), textarea:not([readonly]):not([disabled]), select:not([disabled]), [contenteditable]:not([contenteditable="false"])',
        )
      ) {
        if (++editGeneration.current === 1) setHasEdited(true);
      }
    };
    document.addEventListener("input", rememberEdit, true);
    document.addEventListener("change", rememberEdit, true);
    return () => {
      document.removeEventListener("input", rememberEdit, true);
      document.removeEventListener("change", rememberEdit, true);
    };
  }, []);

  const [isApplying, setIsApplying] = useState(false);
  const [applyFailed, setApplyFailed] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const [countdown, setCountdown] = useState(AUTO_APPLY_SECONDS);
  const [showCelebration, setShowCelebration] = useState(false);

  // Read-and-clear the marker left by the reload (StrictMode-safe).
  useEffect(() => {
    if (consumeJustUpdated()) setShowCelebration(true);
  }, []);

  useEffect(() => {
    if (!showCelebration) return;
    const timer = setTimeout(() => setShowCelebration(false), CELEBRATION_MS);
    return () => clearTimeout(timer);
  }, [showCelebration]);

  useEffect(() => {
    if (!snoozed) return;
    const timer = setTimeout(() => setSnoozed(false), SNOOZE_MS);
    return () => clearTimeout(timer);
  }, [snoozed]);

  const promptVisible = needRefresh && !snoozed && !isApplying;

  useEffect(() => {
    setCountdown(AUTO_APPLY_SECONDS);
    if (!promptVisible || !docVisible) return;
    const id = setInterval(() => {
      if (editGeneration.current > 0 || isUserEditing()) return;
      setCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [promptVisible, docVisible]);

  const handleApply = useCallback(
    (manual) => {
      const editAtApproval = editGeneration.current;
      const editing = isUserEditing();
      if (editAtApproval > 0 || editing) {
        if (
          !manual ||
          !window.confirm(
            "Reload the admin panel now? Any unsaved edits on this page will be lost.",
          )
        )
          return;
      }
      const canReload = () =>
        document.visibilityState !== "hidden" &&
        editAtApproval === editGeneration.current &&
        (manual || !isUserEditing());
      if (!canReload()) return;
      const resetApply = () => {
        setIsApplying(false);
        setApplyFailed(true);
        setCountdown(AUTO_APPLY_SECONDS);
      };
      setIsApplying(true);
      setApplyFailed(false);
      try {
        applyUpdate(canReload, resetApply);
      } catch {
        resetApply();
      }
    },
    [applyUpdate],
  );

  useEffect(() => {
    if (!promptVisible || !docVisible || countdown > 0) return;
    if (editGeneration.current > 0 || isUserEditing()) {
      setCountdown(5);
      return;
    }
    handleApply(false);
  }, [promptVisible, docVisible, countdown, handleApply]);

  useEffect(() => {
    if (!isApplying) return;
    const timer = setTimeout(() => {
      cancelUpdate();
      setIsApplying(false);
      setApplyFailed(true);
    }, APPLY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isApplying, cancelUpdate]);

  return (
    <>
      {showCelebration && (
        <div
          role="status"
          aria-live="polite"
          className="pwa-rise fixed left-1/2 top-20 z-[99991] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2"
        >
          <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-white/95 px-4 py-3 shadow-2xl shadow-emerald-500/20 backdrop-blur dark:border-emerald-800 dark:bg-slate-900/95">
            <div className="absolute inset-0 bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-emerald-500/10" />
            <div className="relative flex items-center gap-3">
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/30">
                <Sparkles className="h-5 w-5 pwa-sparkle" />
                <span className="absolute inset-0 rounded-xl bg-indigo-400/40 pwa-glow" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Admin panel upgraded
                </p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  You are running the latest build.
                </p>
              </div>
              <CheckCircle2 className="ml-auto h-4 w-4 shrink-0 text-emerald-500" />
            </div>
          </div>
        </div>
      )}

      {isApplying && (
        <div
          role="status"
          aria-live="assertive"
          className="pwa-overlay-enter fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/40 p-4 backdrop-blur-sm"
        >
          <div className="pwa-rise w-full max-w-xs rounded-3xl border border-indigo-100 bg-white p-6 text-center shadow-2xl dark:border-indigo-900/60 dark:bg-slate-900">
            <div className="relative mx-auto mb-4 h-16 w-16">
              <span className="absolute inset-0 rounded-2xl bg-indigo-500/30 blur-xl pwa-glow" />
              <span className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/40">
                <Sparkles className="h-8 w-8 pwa-sparkle" />
              </span>
            </div>
            <h2 className="text-base font-black text-slate-900 dark:text-white">
              Upgrading admin panel
            </h2>
            <p className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400">
              Applying the latest interface and features…
            </p>
            <div className="mx-auto mt-4 h-1.5 w-44 overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
              <div className="pwa-bar h-full w-1/3 rounded-full bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-500" />
            </div>
          </div>
        </div>
      )}

      {promptVisible && (
        <div
          role="alert"
          aria-live="polite"
          className="pwa-update-enter fixed bottom-6 right-4 z-[99990] w-[calc(100%-2rem)] max-w-sm"
        >
          <div className="relative overflow-hidden rounded-2xl border border-indigo-200/80 bg-white/95 shadow-2xl shadow-indigo-500/20 backdrop-blur dark:border-indigo-900/60 dark:bg-slate-900/95">
            <div className="h-1 w-full bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-500" />
            <div className="p-4">
              <div className="flex items-start gap-3">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/30">
                  <ArrowUpCircle className="h-5 w-5 pwa-sparkle" />
                  <span className="absolute inset-0 rounded-xl bg-indigo-400/40 pwa-glow" />
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    New admin build deployed
                  </h4>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    The latest tools and fixes are ready. Reload to sync the
                    interface.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSnoozed(true)}
                  aria-label="Remind me later"
                  className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-300"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  <span>
                    {hasEdited
                      ? "Update when you’re done editing"
                      : applyFailed
                        ? "Update could not be applied automatically"
                        : `Updating automatically in ${countdown}s`}
                  </span>
                  <span className="text-slate-400">admin</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-950">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-purple-500 transition-all duration-1000 ease-linear"
                    style={{
                      width: `${(countdown / AUTO_APPLY_SECONDS) * 100}%`,
                    }}
                  />
                </div>
              </div>

              <div className="mt-3 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleApply(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-600/30 transition-all duration-200 hover:bg-indigo-700 active:scale-95"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Update now
                </button>
                <button
                  type="button"
                  onClick={() => setSnoozed(true)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  Later
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
