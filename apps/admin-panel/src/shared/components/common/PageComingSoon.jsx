/**
 * Page Coming Soon Wrapper
 *
 * Wraps individual pages to show Coming Soon based on config.
 * Use this to wrap any page component.
 *
 * Usage:
 * <PageComingSoon pageKey="liveTests">
 *   <LiveTests />
 * </PageComingSoon>
 */

import { useState, useEffect } from "react";
import ComingSoon from "./ComingSoon";
import {
  isPageComingSoon,
  getComingSoonConfig,
} from "../../config/comingSoonConfig";
import { apiClient } from "../../lib/apiClient";

export default function PageComingSoon({ pageKey, children, fallback }) {
  const [showComingSoon, setShowComingSoon] = useState(false);
  const [config, setConfig] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showRealContent, _setShowRealContent] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // FIX CRIT-10: Fetch coming soon config from API instead of localStorage
    const checkStatus = async () => {
      try {
        // Try to fetch from API first
        const response = await apiClient.get("/admin/coming-soon-config");
        if (response.data?.success) {
          const pageConfig = response.data.data.pages?.find(
            (p) => p.key === pageKey,
          );
          if (pageConfig) {
            setShowComingSoon(pageConfig.comingSoon);
            setConfig(pageConfig);
          }
        }
      } catch {
        // Fallback to static config (not localStorage)
        setShowComingSoon(isPageComingSoon(pageKey));
        setConfig(getComingSoonConfig(pageKey));
      } finally {
        setLoading(false);
      }
    };

    // Check admin status via API session (not localStorage)
    const checkAdminStatus = async () => {
      try {
        const response = await apiClient.get("/auth/me");
        if (response.data?.success) {
          setIsAdmin(response.data.data?.role === "admin");
        }
      } catch {
        setIsAdmin(false);
      }
    };

    checkStatus();
    checkAdminStatus();

    // Listen for config changes via custom event (not localStorage)
    const handleConfigChange = () => checkStatus();
    window.addEventListener("comingSoonConfigChanged", handleConfigChange);

    return () => {
      window.removeEventListener("comingSoonConfigChanged", handleConfigChange);
    };
  }, [pageKey]);

  // Show loading state while fetching
  if (loading) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading page"
        className="min-h-screen bg-gray-50 dark:bg-gray-950 flex items-center justify-center px-4 py-12"
      >
        <span className="sr-only">Loading page...</span>
        <div aria-hidden="true" className="max-w-3xl w-full space-y-8">
          {/* Centered Page Header Skeleton */}
          <div className="text-center space-y-4">
            <div
              className="skeleton-enhanced w-24 h-24 mx-auto"
              style={{ borderRadius: "9999px" }}
            />
            <div className="skeleton-enhanced h-8 w-64 mx-auto rounded-xl" />
            <div className="space-y-2 max-w-md mx-auto">
              <div className="skeleton-enhanced h-4 w-full rounded" />
              <div className="skeleton-enhanced h-4 w-4/5 mx-auto rounded" />
            </div>
            <div
              className="skeleton-enhanced h-8 w-44 mx-auto"
              style={{ borderRadius: "9999px" }}
            />
            <div className="skeleton-enhanced h-11 w-40 mx-auto rounded-xl" />
          </div>

          {/* Feature Cards Skeleton */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[0, 1, 2].map((cardIdx) => (
              <div
                key={cardIdx}
                className="bg-white dark:bg-gray-900 border border-gray-200/80 dark:border-gray-800 rounded-2xl p-5 space-y-3"
              >
                <div className="skeleton-enhanced w-10 h-10 rounded-xl" />
                <div className="skeleton-enhanced h-5 w-2/3 rounded" />
                <div className="space-y-2">
                  <div className="skeleton-enhanced h-3.5 w-full rounded" />
                  <div className="skeleton-enhanced h-3.5 w-4/5 rounded" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // If not showing Coming Soon or admin override, render children
  if (!showComingSoon || (isAdmin && showRealContent)) {
    return children;
  }

  // Show Coming Soon or fallback
  if (fallback) {
    return fallback;
  }

  return (
    <ComingSoon
      title={config?.title || "Coming Soon"}
      message={
        config?.message || "We are working hard to bring this content to you."
      }
      submessage={config?.submessage || "Stay tuned for updates!"}
      estimatedTime={config?.estimatedTime}
      showNotificationButton={config?.showNotificationButton !== false}
      backLink={config?.backLink || "/"}
      backText={config?.backText || "Go Back"}
      icon={config?.icon}
    />
  );
}

/**
 * HOC to wrap a component with Coming Soon functionality
 *
 * Usage:
 * export default withComingSoon(MyComponent, 'liveTests')
 */
export function withComingSoon(Component, pageKey) {
  return function WrappedComponent(props) {
    return (
      <PageComingSoon pageKey={pageKey}>
        <Component {...props} />
      </PageComingSoon>
    );
  };
}
