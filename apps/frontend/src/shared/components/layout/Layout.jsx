import { useLocation, Outlet } from "react-router-dom";
import { useState, useEffect, Suspense } from "react";
import Navbar from "./Navbar";
import Sidebar from "./Sidebar";
import LeftSidebar from "./LeftSidebar";
import BottomNav from "./BottomNav";
import Footer from "./Footer";
import { useAuth } from "../../providers/AuthContext";
import PageTransition from "../animations/PageTransition.jsx";
import CursorAndScrollEffects from "../animations/CursorAndScrollEffects.jsx";

function Layout() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [navMode, setNavMode] = useState("left");
  const location = useLocation();
  const { user, loading: _loading } = useAuth();

  // Hydration guard: only access window/localStorage after mount (SSR-safe)
  useEffect(() => {
    setIsHydrated(true);
    if (typeof window !== "undefined") {
      setIsMobile(window.innerWidth < 768);
      const saved = localStorage.getItem("trstprep_navMode");
      setNavMode(saved || "left");
    }
  }, []);

  useEffect(() => {
    if (!isHydrated || typeof window === "undefined") return;
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener("resize", checkMobile);
    return () => window.removeEventListener("resize", checkMobile);
  }, [isHydrated]);

  useEffect(() => {
    if (!isHydrated || typeof window === "undefined") return;
    const savedNavMode = localStorage.getItem("trstprep_navMode");
    if (savedNavMode) {
      setNavMode(savedNavMode);
    } else {
      setNavMode("left");
    }
  }, [user, isHydrated]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  // Announce route changes to screen readers (H22: no aria-live region).
  const [routeAnnouncement, setRouteAnnouncement] = useState("");

  useEffect(() => {
    const segments = location.pathname.split("/").filter(Boolean);
    const label =
      segments.length === 0
        ? "Home"
        : segments[segments.length - 1]
            .replace(/-/g, " ")
            .replace(/\b\w/g, (c) => c.toUpperCase());
    setRouteAnnouncement(`Navigated to ${label}`);
  }, [location.pathname]);

  const toggleSidebar = () => setSidebarOpen(!sidebarOpen);
  const closeSidebar = () => setSidebarOpen(false);

  const toggleNavMode = () => {
    const newMode = navMode === "top" ? "left" : "top";
    setNavMode(newMode);
    if (typeof window !== "undefined") {
      localStorage.setItem("trstprep_navMode", newMode);
    }
  };

  // Auth pages (login, signup, etc.) should never render the desktop left sidebar layout
  const isAuthPage = [
    "/login",
    "/signup",
    "/verify-email",
    "/forgot-password",
    "/reset-password",
  ].includes(location.pathname);

  // Practice session mode check (matches real test environment: hide Navbar, BottomNav, and Sidebars)
  const [isPracticeMode, setIsPracticeMode] = useState(() => {
    return (
      typeof window !== "undefined" &&
      (location.pathname.startsWith("/practice/session") ||
        location.pathname.startsWith("/live-tests/") ||
        location.pathname.startsWith("/live-test/") ||
        location.pathname.includes("/tests/") ||
        document.body.classList.contains("practice-session-active") ||
        document.body.classList.contains("practice-mode-active"))
    );
  });

  useEffect(() => {
    const checkPractice = () => {
      const active =
        location.pathname.startsWith("/practice/session") ||
        location.pathname.startsWith("/live-tests/") ||
        location.pathname.startsWith("/live-test/") ||
        location.pathname.includes("/tests/") ||
        (typeof document !== "undefined" &&
          (document.body.classList.contains("practice-session-active") ||
            document.body.classList.contains("practice-mode-active")));
      setIsPracticeMode(Boolean(active));
    };

    checkPractice();

    const handlePracticeEvent = (e) => {
      setIsPracticeMode(Boolean(e?.detail?.active));
    };

    window.addEventListener(
      "trstprep:practice-mode-change",
      handlePracticeEvent,
    );
    return () => {
      window.removeEventListener(
        "trstprep:practice-mode-change",
        handlePracticeEvent,
      );
    };
  }, [location.pathname]);

  // Left nav mode applies on desktop whenever navMode is 'left' for authenticated users on app routes
  // Guarded by isHydrated to avoid SSR mismatch from window/localStorage access
  const isLeftNavMode =
    isHydrated &&
    navMode === "left" &&
    !isMobile &&
    !isAuthPage &&
    !isPracticeMode &&
    !!user;

  return (
    <div
      className={`min-h-screen bg-[#F5F7FB] dark:bg-slate-950 text-gray-900 dark:text-gray-100 w-full max-w-full ${isLeftNavMode ? "desktop-left-nav-mode" : ""}`}
    >
      {/* Skip to main content */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-indigo-600 focus:text-white focus:rounded-lg focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:ring-offset-2"
      >
        Skip to main content
      </a>

      {/* Screen-reader route change announcements (H22) */}
      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {routeAnnouncement}
      </div>

      {/* Top Navbar — hidden in practice mode to match real test environment */}
      {!isPracticeMode && (
        <header role="banner">
          <Navbar
            onMenuClick={toggleSidebar}
            isLeftNavMode={isLeftNavMode}
            onNavModeToggle={toggleNavMode}
          />
        </header>
      )}

      {/* Global Cursor Spotlight & Scroll Progress Bar — hidden in practice mode */}
      {!isPracticeMode && (
        <CursorAndScrollEffects
          showLeftSidebarOffset={!isPracticeMode && isLeftNavMode}
        />
      )}

      {/* Desktop Left Sidebar — hidden in practice mode */}
      {!isPracticeMode && isLeftNavMode && <LeftSidebar />}

      {/* Mobile Sidebar (Right Side) — hidden in practice mode */}
      {!isPracticeMode && (
        <Sidebar
          isOpen={sidebarOpen}
          onClose={closeSidebar}
          isMobile={isMobile}
          isLeftNavMode={false}
        />
      )}

      <main
        id="main-content"
        tabIndex={-1}
        className={`
           ${isPracticeMode ? "p-0 m-0 w-full max-w-full" : "pb-[calc(4.15rem+env(safe-area-inset-bottom,0px))] md:pb-0"}
           ${!isPracticeMode && isLeftNavMode ? "lg:ml-[260px]" : ""}
         `}
      >
        <PageTransition className="min-h-screen bg-[#F5F7FB] dark:bg-slate-950 dot-matrix-surface">
          <Suspense
            fallback={
              <div
                className="min-h-[60vh] flex items-center justify-center"
                role="status"
                aria-busy="true"
                aria-label="Loading page content"
              >
                <div className="spinner" aria-hidden="true" />
                <span className="sr-only">Loading...</span>
              </div>
            }
          >
            <Outlet />
          </Suspense>
        </PageTransition>
      </main>

      {/* Mobile Bottom Navigation — hidden in practice mode to match real test environment */}
      {!isPracticeMode && <BottomNav />}

      {/* Content information / Site-wide Footer (homepage only) */}
      {!isPracticeMode && location.pathname === "/" && (
        <Footer isLeftNavMode={isLeftNavMode} />
      )}
    </div>
  );
}

export default Layout;
