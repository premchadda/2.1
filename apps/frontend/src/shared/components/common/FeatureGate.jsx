import { usePublicSettings } from "../../hooks/usePublicSettings";
import ComingSoon from "./ComingSoon";
import { Clock, Bell, Sparkles, Loader2 } from "lucide-react";
import { useState } from "react";
import { api } from "../../lib/dataService.js";
import { useAuth } from "../../providers/AuthContext";
import { toast } from "react-hot-toast";
import { getErrorStatus } from "../../lib/apiClient.js";

/**
 * FeatureGate — wraps a page or section and shows "Coming Soon" if the
 * corresponding flag is enabled in admin settings.
 *
 * Two modes:
 *
 * 1. Page-level (default) — replaces the entire page:
 *    <FeatureGate pageKey="liveTests">
 *      <LiveTests />
 *    </FeatureGate>
 *
 * 2. Section-level — renders a compact inline placeholder within the page:
 *    <FeatureGate sectionKey="analysis:difficulty" type="section">
 *      <DifficultyBreakdown />
 *    </FeatureGate>
 */
export default function FeatureGate({
  pageKey,
  featureKey,
  sectionKey,
  children,
  fallbackBackLink = "/",
  fallbackBackText = "Go Back",
  variant = "card",
  minHeight = "200px",
}) {
  const { isComingSoon, getComingSoonConfig, isFeatureEnabled, isLoading } =
    usePublicSettings();

  const key = sectionKey || pageKey;

  // While settings are loading, show a brief skeleton so we don't flash
  // the real content before the coming-soon check completes.
  if (isLoading) {
    if (sectionKey) {
      if (variant === "banner") {
        return (
          <div
            className="flex items-center gap-3 px-4 py-2.5 bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-xl"
            role="status"
            aria-busy="true"
            aria-label="Loading section"
          >
            <span className="sr-only">Loading section...</span>
            <div
              className="w-4 h-4 rounded-full skeleton-enhanced flex-shrink-0"
              aria-hidden="true"
            />
            <div
              className="h-3.5 flex-1 max-w-xs rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-4 w-16 rounded-full skeleton-enhanced flex-shrink-0"
              aria-hidden="true"
            />
          </div>
        );
      }
      return (
        <div
          className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 flex flex-col justify-between gap-4"
          style={{ minHeight }}
          role="status"
          aria-busy="true"
          aria-label="Loading section"
        >
          <span className="sr-only">Loading section...</span>
          <div className="flex items-center gap-3">
            <div
              className="w-11 h-11 rounded-xl skeleton-enhanced flex-shrink-0"
              aria-hidden="true"
            />
            <div className="flex-1 space-y-2">
              <div
                className="h-4 w-1/2 rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-3 w-1/3 rounded skeleton-enhanced"
                aria-hidden="true"
              />
            </div>
          </div>
          <div className="space-y-2">
            <div
              className="h-3.5 w-full rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-5/6 rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
          <div className="flex items-center justify-between pt-2">
            <div
              className="h-5 w-20 rounded-full skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-8 w-24 rounded-lg skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>
      );
    }
    return (
      <div
        className="min-h-screen bg-gray-50 dark:bg-gray-900"
        role="status"
        aria-busy="true"
        aria-label="Loading page"
      >
        <span className="sr-only">Loading page...</span>
        <div className="hidden sm:block bg-white dark:bg-gray-800 border-b border-gray-100 dark:border-gray-700">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center gap-2">
            <div
              className="h-3.5 w-14 rounded skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-3.5 w-28 rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>
        <div className="bg-white dark:bg-gray-800/80 border-b border-gray-100 dark:border-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-3">
            <div
              className="h-8 w-64 max-w-full rounded-lg skeleton-enhanced"
              aria-hidden="true"
            />
            <div
              className="h-4 w-96 max-w-full rounded skeleton-enhanced"
              aria-hidden="true"
            />
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div
              key={`gate-skel-${idx}`}
              className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-5 space-y-4"
            >
              <div
                className="h-5 w-3/4 rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-3.5 w-full rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-3.5 w-2/3 rounded skeleton-enhanced"
                aria-hidden="true"
              />
              <div
                className="h-9 w-full rounded-lg skeleton-enhanced"
                aria-hidden="true"
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (featureKey && !isFeatureEnabled(featureKey)) {
    return (
      <ComingSoon
        title="Feature unavailable"
        message="This feature is currently disabled by the administrator."
        showNotificationButton={false}
        backLink={fallbackBackLink}
        backText={fallbackBackText}
      />
    );
  }

  if (!isComingSoon(key)) {
    return children;
  }

  const config = getComingSoonConfig(key) || {};

  // Page-level: full Coming Soon page
  if (!sectionKey) {
    return (
      <ComingSoon
        title={config.title || "Coming Soon"}
        message={
          config.message || "We are working hard to bring this content to you."
        }
        estimatedTime={config.estimatedTime || null}
        showNotificationButton={true}
        notificationTopic={`feature:${key}`}
        backLink={fallbackBackLink}
        backText={fallbackBackText}
      />
    );
  }

  // Section-level: inline placeholder
  return (
    <SectionComingSoon
      config={config}
      sectionKey={key}
      variant={variant}
      minHeight={minHeight}
    />
  );
}

/**
 * Compact inline Coming Soon placeholder for sections within a page.
 */
function SectionComingSoon({
  config,
  _sectionKey,
  variant = "card",
  minHeight = "200px",
}) {
  const { isAuthenticated } = useAuth();
  const [subscribing, setSubscribing] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  const handleSubscribe = async () => {
    if (!isAuthenticated) {
      toast.error("Please sign in to receive notifications");
      return;
    }
    setSubscribing(true);
    try {
      await api.post("/api/notifications/subscribe", {
        type: "coming_soon",
      });
      setSubscribed(true);
      toast.success("You will be notified when this is available!");
    } catch (error) {
      if (getErrorStatus(error) === 409 || getErrorStatus(error) === 400) {
        setSubscribed(true);
        toast.success("You are already subscribed!");
      } else {
        toast.error("Failed to subscribe. Please try again.");
      }
    } finally {
      setSubscribing(false);
    }
  };

  if (variant === "banner") {
    return (
      <div className="flex items-center gap-3 px-4 py-2.5 bg-gradient-to-r from-indigo-50 to-purple-50 dark:from-indigo-900/20 dark:to-purple-900/20 border border-indigo-100 dark:border-indigo-800 rounded-xl">
        <Clock className="w-4 h-4 text-indigo-500 flex-shrink-0" />
        <span className="text-xs font-medium text-indigo-700 dark:text-indigo-300 flex-1">
          {config.message || "This section is coming soon."}
        </span>
        {config.estimatedTime && (
          <span className="text-[10px] text-indigo-400 font-bold flex-shrink-0">
            {config.estimatedTime}
          </span>
        )}
      </div>
    );
  }

  if (variant === "inline") {
    return (
      <div
        className="flex items-center justify-center gap-2 py-6 text-center"
        style={{ minHeight }}
      >
        <Clock className="w-5 h-5 text-gray-300" />
        <div>
          <p className="text-sm font-medium text-gray-400">
            {config.title || "Coming Soon"}
          </p>
          {config.estimatedTime && (
            <p className="text-[10px] text-gray-300 mt-0.5">
              {config.estimatedTime}
            </p>
          )}
        </div>
      </div>
    );
  }

  // 'card' variant
  return (
    <div
      className="flex flex-col items-center justify-center text-center px-6 py-8 bg-gradient-to-br from-slate-50 to-indigo-50/30 dark:from-gray-800 dark:to-indigo-900/10 rounded-2xl border border-dashed border-indigo-100 dark:border-indigo-800"
      style={{ minHeight }}
    >
      <div className="relative mb-4">
        <div className="w-14 h-14 bg-gradient-to-br from-indigo-100 to-purple-100 dark:from-indigo-900/30 dark:to-purple-900/30 rounded-2xl flex items-center justify-center">
          <Clock className="w-7 h-7 text-indigo-500" />
        </div>
        <Sparkles className="absolute -top-1 -right-1 w-4 h-4 text-yellow-400 animate-pulse" />
      </div>

      <h3 className="text-base font-bold text-gray-900 dark:text-white mb-1">
        {config.title || "Coming Soon"}
      </h3>
      <p className="text-xs text-gray-500 dark:text-gray-400 max-w-xs mb-3">
        {config.message || "We are working on this section."}
      </p>

      {config.estimatedTime && (
        <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 rounded-full text-[10px] font-bold mb-4">
          <Clock className="w-3 h-3" />
          {config.estimatedTime}
        </div>
      )}

      {subscribed ? (
        <div className="flex items-center gap-1.5 text-xs font-medium text-green-600 dark:text-green-400">
          <Bell className="w-3.5 h-3.5" />
          You'll be notified when this launches!
        </div>
      ) : (
        <button
          onClick={handleSubscribe}
          disabled={subscribing}
          className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition disabled:opacity-50"
        >
          {subscribing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Subscribing...
            </>
          ) : (
            <>
              <Bell className="w-3.5 h-3.5" /> Notify me
            </>
          )}
        </button>
      )}
    </div>
  );
}
