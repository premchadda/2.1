import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import {
  ArrowUpCircle,
  CheckCircle2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import usePwaUpdate from "../../hooks/usePwaUpdate";
import {
  consumeJustUpdated,
  isActiveTestPath,
  isUserEditing,
} from "../../lib/pwaUpdate";

// Auto-apply delay. Long enough to read the card, short enough that a deploy
// reaches an idle user almost immediately. The user can cancel ("Later").
const AUTO_APPLY_SECONDS = 10;
// After "Later", re-offer the update instead of hiding it for the session.
const SNOOZE_MS = 10 * 60 * 1000;
const CELEBRATION_MS = 6000;
// If the reload never happens (no waiting worker / offline race), stop showing
// the overlay and let the user retry instead of leaving a fake spinner.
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
 * PWA / SPA update prompt.
 *
 * Shows an animated card as soon as a new deployed build is detected, then
 * auto-applies it after a short countdown UNLESS:
 *   - the student is inside an active test (/tests/, /live-tests/, /practice/...),
 *   - the user is typing or a modal is open,
 *   - the tab is hidden, or
 *   - the user pressed "Later" (snoozed, then re-offered).
 *
 * After the reload a short "interface upgraded" celebration confirms it.
 */
export default function PwaUpdatePrompt() {
  const location = useLocation();
  const { needRefresh, applyUpdate } = usePwaUpdate();
  const docVisible = useDocumentVisible();

  const [isApplying, setIsApplying] = useState(false);
  const [applyFailed, setApplyFailed] = useState(false);
  const [snoozed, setSnoozed] = useState(false);
  const [countdown, setCountdown] = useState(AUTO_APPLY_SECONDS);
  const [wasDeferred, setWasDeferred] = useState(false);
  const [showCelebration, setShowCelebration] = useState(false);

  const isInActiveTest = isActiveTestPath(location.pathname);

  // Read-and-clear the marker left by the reload. Done in an effect so
  // StrictMode's double-invoked initializers can't eat the celebration.
  useEffect(() => {
    if (consumeJustUpdated()) setShowCelebration(true);
  }, []);

  // Remember that an update arrived while the student was in a test, so the
  // card can explain why it is only appearing now.
  useEffect(() => {
    if (needRefresh && isInActiveTest) setWasDeferred(true);
  }, [needRefresh, isInActiveTest]);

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

  const promptVisible =
    needRefresh && !isInActiveTest && !snoozed && !isApplying;

  // Countdown ticker: pauses while the tab is hidden or the user is editing.
  useEffect(() => {
    setCountdown(AUTO_APPLY_SECONDS);
    if (!promptVisible || !docVisible) return;
    const id = setInterval(() => {
      if (isUserEditing()) return;
      setCountdown((value) => Math.max(0, value - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [promptVisible, docVisible]);

  const handleApply = useCallback(async () => {
    setIsApplying(true);
    setApplyFailed(false);
    try {
      await applyUpdate();
    } catch {
      setIsApplying(false);
      setApplyFailed(true);
      setCountdown(AUTO_APPLY_SECONDS);
    }
  }, [applyUpdate]);

  // Auto-apply when the countdown finishes, but never mid-edit.
  useEffect(() => {
    if (!promptVisible || countdown > 0) return;
    if (isUserEditing()) {
      setCountdown(5);
      return;
    }
    handleApply();
  }, [promptVisible, countdown, handleApply]);

  // Safety net: if the reload doesn't happen, don't leave the overlay forever.
  useEffect(() => {
    if (!isApplying) return;
    const timer = setTimeout(() => {
      setIsApplying(false);
      setApplyFailed(true);
    }, APPLY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [isApplying]);

  return (
    <>
      {showCelebration && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-20 left-1/2 z-[99991] w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 pwa-rise"
        >
          <div className="relative overflow-hidden rounded-2xl border border-emerald-200 bg-white/95 px-4 py-3 shadow-2xl shadow-emerald-500/20 backdrop-blur dark:border-emerald-800 dark:bg-gray-900/95">
            <div className="absolute inset-0 bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-emerald-500/10" />
            <div className="relative flex items-center gap-3">
              <span className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/30">
                <Sparkles className="h-5 w-5 pwa-sparkle" />
                <span className="absolute inset-0 rounded-xl bg-indigo-400/40 pwa-glow" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-gray-900 dark:text-white">
                  Interface upgraded
                </p>
                <p className="truncate text-xs text-gray-500 dark:text-gray-400">
                  You are on the latest version of Trstprep.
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
          <div className="pwa-rise w-full max-w-xs rounded-3xl border border-indigo-100 bg-white p-6 text-center shadow-2xl dark:border-indigo-900/60 dark:bg-gray-900">
            <div className="relative mx-auto mb-4 h-16 w-16">
              <span className="absolute inset-0 rounded-2xl bg-indigo-500/30 blur-xl pwa-glow" />
              <span className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/40">
                <Sparkles className="h-8 w-8 pwa-sparkle" />
              </span>
            </div>
            <h2 className="text-base font-black text-gray-900 dark:text-white">
              Upgrading Trstprep
            </h2>
            <p className="mt-1 text-xs font-medium text-gray-500 dark:text-gray-400">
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
          className="pwa-update-enter fixed bottom-20 right-4 z-[99990] w-[calc(100%-2rem)] max-w-sm sm:bottom-6"
        >
          <div className="relative overflow-hidden rounded-2xl border border-indigo-200/80 bg-white/95 shadow-2xl shadow-indigo-500/20 backdrop-blur dark:border-indigo-900/60 dark:bg-gray-900/95">
            <div className="h-1 w-full bg-gradient-to-r from-indigo-500 via-purple-500 to-emerald-500" />
            <div className="p-4">
              <div className="flex items-start gap-3">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 text-white shadow-lg shadow-indigo-500/30">
                  <ArrowUpCircle className="h-5 w-5 pwa-sparkle" />
                  <span className="absolute inset-0 rounded-xl bg-indigo-400/40 pwa-glow" />
                </span>
                <div className="min-w-0 flex-1">
                  <h4 className="text-sm font-bold text-gray-900 dark:text-white">
                    New version deployed
                  </h4>
                  <p className="mt-0.5 text-xs leading-relaxed text-gray-500 dark:text-gray-400">
                    {wasDeferred
                      ? "An update was postponed while you were in a test. Apply it now for the latest fixes and features."
                      : "A fresh build with the latest features and fixes is ready."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSnoozed(true)}
                  aria-label="Remind me later"
                  className="rounded-md p-1 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800 dark:hover:text-gray-300"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mt-3">
                <div className="flex items-center justify-between text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                  <span>
                    {applyFailed
                      ? "Update could not be applied automatically"
                      : `Updating automatically in ${countdown}s`}
                  </span>
                  <span className="text-gray-400">v-next</span>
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
                  onClick={handleApply}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm shadow-indigo-600/30 transition-all duration-200 hover:bg-indigo-700 active:scale-95"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Update now
                </button>
                <button
                  type="button"
                  onClick={() => setSnoozed(true)}
                  className="rounded-lg px-2.5 py-1.5 text-xs text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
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
