import { getActiveManagedDialog } from "@trstprep/shared-hooks/useAccessibleDialog.js";
import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  lazy,
  Suspense,
} from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  LogOut,
  Menu,
  X,
  ChevronRight,
  Search,
  ChevronDown,
  BarChart3,
  User,
  Crown,
  Moon,
  Sun,
  RotateCw,
} from "lucide-react";
import { useAuth } from "../providers/AuthContext";
import { useTheme } from "../context/ThemeContext";
import adminNavConfig, {
  getNavItemByPath,
  getSearchNavItems,
  matchesNavPath,
} from "../config/adminNavConfig";
import {
  CONTENT_BUILDER,
  MANAGEMENT,
  WORKSPACE_LABELS,
  categoriesForWorkspace,
  mobileWorkspaceLinks,
  workspaceCanRestore,
  workspaceForLocation,
  workspaceHome,
} from "../config/adminWorkspaces";
import { Logo, PageTransition } from "./index.jsx";
// Heavy shell extras split out so the initial admin bundle stays lean:
// CommandPalette (~search + nav index) and AdminBottomNav load on demand.
// (Lucide icons already ship in a separate `icons` chunk via vite manualChunks.)
const CommandPalette = lazy(() => import("./common/CommandPalette.jsx"));
const AdminBottomNav = lazy(() => import("./AdminBottomNav.jsx"));
import { filterAndRank, getHighlightedParts } from "../utils/searchUtils";
import {
  canAccessResource,
  getResourceFromPath,
  hasPermission,
  hasScopedApiPermission,
  scopedAdminPageResource,
} from "../lib/rbac";
import { isSafeImageUrl } from "../lib/sanitizeHtml";
import { DEV_FALLBACK_URL } from "../lib/apiBase.js";
import { getAssetUrl } from "@trstprep/shared-config";

// Main site URL - can be changed via environment variable.
// Fail-closed: null when unset (outside DEV) so "View Site" links hide
// instead of pointing at a wrong origin.
const MAIN_SITE_URL =
  import.meta.env.VITE_MAIN_SITE_URL ||
  import.meta.env.VITE_FRONTEND_URL ||
  (import.meta.env.DEV ? DEV_FALLBACK_URL : null);

export default function AdminLayout() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMoreOnly, setMobileMoreOnly] = useState(false);
  const dirtyEditors = useRef(new Set());
  const mobileDrawer = useRef(null);
  const [expandedSections, setExpandedSections] = useState({});
  const [searchQuery, setSearchQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [_mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  // Avatar load failure keyed by avatar URL (replaces direct DOM mutation
  // in onError, which breaks under re-renders/StrictMode).
  const [avatarFailed, setAvatarFailed] = useState(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { isDarkMode, toggleDarkMode } = useTheme();

  const handlePageRefresh = useCallback(() => {
    setIsRefreshing(true);
    setRefreshKey((prev) => prev + 1);
    window.dispatchEvent(
      new CustomEvent("admin:refresh-data", {
        detail: { timestamp: Date.now() },
      }),
    );
    setTimeout(() => {
      setIsRefreshing(false);
    }, 600);
  }, []);

  // Cmd+K / Ctrl+K keyboard shortcut for command palette
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.defaultPrevented || e.isComposing || e.repeat) return;
      if (
        (e.metaKey || e.ctrlKey) &&
        !e.altKey &&
        e.key.toLowerCase() === "k"
      ) {
        const activeDialog = getActiveManagedDialog(document);
        // Never stack the low-z shell palette behind a higher-z page modal.
        if (
          activeDialog &&
          !activeDialog.matches("[data-admin-command-palette]")
        )
          return;
        e.preventDefault();
        setCommandPaletteOpen((p) => !p);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Get user initials for avatar fallback - trimmed and filtered
  const getUserInitials = () => {
    if (!user?.name) return "A";
    return (
      user.name
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((n) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2) || "A"
    );
  };

  // Check if user has a valid avatar URL - now uses isSafeImageUrl.
  // A previously-failed URL stays failed until the avatar value changes.
  const hasValidAvatar =
    isSafeImageUrl(user?.avatar) && avatarFailed !== user?.avatar;
  useEffect(() => {
    setAvatarFailed(null);
  }, [user?.avatar]);

  // Resolve avatar URL - resolves relative paths to backend asset URL
  const getAvatarUrl = (avatar) => {
    if (!isSafeImageUrl(avatar)) return "";
    return getAssetUrl(String(avatar).trim());
  };

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false);
    setSearchOpen(false);
    setMobileSearchOpen(false);
    setSearchQuery("");
    setIsProfileOpen(false);
  }, [location.pathname]);

  // Close mobile menu on resize to desktop
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 768) {
        setMobileMenuOpen(false);
        setMobileSearchOpen(false);
      }
    };
    const handleClickOutside = (e) => {
      if (!e.target.closest(".admin-profile-dropdown")) {
        setIsProfileOpen(false);
      }
      if (!e.target.closest(".admin-search-container")) {
        setSearchOpen(false);
      }
    };
    window.addEventListener("resize", handleResize);
    document.addEventListener("click", handleClickOutside);
    return () => {
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("click", handleClickOutside);
    };
  }, []);

  const workspaceMode = workspaceForLocation(location);
  const primaryPage = getNavItemByPath(location.pathname);
  const currentPage = matchesNavPath(
    "/admin/diagnostic-health",
    location.pathname,
  )
    ? {
        ...primaryPage?.views.find((view) => view.id === "diagnostic-health"),
        views: [],
      }
    : primaryPage;
  const currentPageId = currentPage?.id;
  const pageTitle =
    currentPageId === "dashboard"
      ? `${WORKSPACE_LABELS[workspaceMode]} Dashboard`
      : currentPage?.name || "Admin Panel";

  useEffect(() => {
    const currentCategory = adminNavConfig.categories.find((category) =>
      category.items.some((item) => item.id === currentPageId),
    );
    if (currentCategory) {
      setExpandedSections((prev) =>
        prev[currentCategory.id] !== false
          ? prev
          : { ...prev, [currentCategory.id]: true },
      );
    }
  }, [currentPageId]);

  const canViewItem = useCallback(
    ({ path }) => {
      const permissions = Array.isArray(user?.permissions)
        ? user.permissions
        : [];
      const scopedResource = scopedAdminPageResource(path);
      if (scopedResource)
        return hasScopedApiPermission(permissions, scopedResource, "view");
      const resource = getResourceFromPath(path);
      if (!canAccessResource(permissions, resource, false)) return false;

      const guardedPaths = [
        "/admin/audit-trail",
        "/admin/live-monitor",
        "/admin/live-proctoring",
        "/admin/logs",
        "/admin/backups",
        "/admin/two-factor",
        "/admin/payments",
        "/admin/moderation",
      ];
      if (!guardedPaths.includes(path)) return true;
      return hasPermission(permissions, `${resource}:view`);
    },
    [user],
  );

  const accessibleCategories = useMemo(
    () =>
      adminNavConfig.categories.map((category) => ({
        ...category,
        items: category.items.flatMap((item) => {
          const allowedViews = item.views.filter(canViewItem);
          const destination = item.views.length ? allowedViews[0] : item;
          return destination && canViewItem(destination)
            ? [{ ...item, path: destination.path, views: allowedViews }]
            : [];
        }),
      })),
    [canViewItem],
  );

  const workspaceCategories = useMemo(
    () => ({
      [MANAGEMENT]: categoriesForWorkspace(accessibleCategories, MANAGEMENT),
      [CONTENT_BUILDER]: categoriesForWorkspace(
        accessibleCategories,
        CONTENT_BUILDER,
      ),
    }),
    [accessibleCategories],
  );
  const modeCategories = workspaceCategories[workspaceMode];
  const mobileLinks = mobileWorkspaceLinks(modeCategories, workspaceMode);

  const accountId = user?.id ?? user?._id;
  const routeKeyPrefix =
    accountId != null ? `trstprep.admin.workspace.${accountId}.` : null;
  useEffect(() => {
    const route = location.pathname + location.search + location.hash;
    if (!routeKeyPrefix || !workspaceCanRestore(modeCategories, route)) return;
    try {
      sessionStorage.setItem(routeKeyPrefix + workspaceMode, route);
    } catch {
      // Storage may be disabled; canonical URLs still restore the active mode.
    }
  }, [
    location.pathname,
    location.search,
    location.hash,
    routeKeyPrefix,
    modeCategories,
    workspaceMode,
  ]);

  useEffect(() => {
    const dirty = dirtyEditors.current;
    dirty.clear();
    const rememberEdit = (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (!target.matches("input, textarea, select, [contenteditable=true]"))
        return;
      const editor = target.closest("form, [role=dialog], [aria-modal=true]");
      if (editor) dirty.add(editor);
    };
    const clearReset = (event) => dirty.delete(event.target);
    document.addEventListener("input", rememberEdit, true);
    document.addEventListener("change", rememberEdit, true);
    document.addEventListener("reset", clearReset, true);
    return () => {
      document.removeEventListener("input", rememberEdit, true);
      document.removeEventListener("change", rememberEdit, true);
      document.removeEventListener("reset", clearReset, true);
      dirty.clear();
    };
  }, [location.pathname, accountId]);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const opener = document.activeElement;
    mobileDrawer.current?.querySelector("button")?.focus();
    const close = (event) => {
      if (event.defaultPrevented || getActiveManagedDialog(document)) return;
      if (event.key === "Escape") setMobileMenuOpen(false);
    };
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("keydown", close);
      if (opener?.isConnected) opener.focus();
    };
  }, [mobileMenuOpen]);

  const switchWorkspace = (mode) => {
    if (mode === workspaceMode) return;
    const hasUnsavedEdits = [...dirtyEditors.current].some(
      (editor) =>
        editor.isConnected &&
        !editor.closest("[hidden], [aria-hidden=true], [inert]"),
    );
    if (
      hasUnsavedEdits &&
      !window.confirm(
        "You may have unsaved changes. Leave this page and switch workspaces?",
      )
    )
      return;
    let destination = workspaceHome(mode);
    try {
      const saved =
        routeKeyPrefix && sessionStorage.getItem(routeKeyPrefix + mode);
      if (saved && workspaceCanRestore(workspaceCategories[mode], saved))
        destination = saved;
    } catch {
      // Use the dashboard instead when browser storage is unavailable.
    }
    setMobileMenuOpen(false);
    navigate(destination);
  };

  // Filter navigation based on permissions and search
  const filteredNav = useMemo(() => {
    const query = searchQuery.trim();
    if (!query) {
      return modeCategories.filter((category) => category.items.length > 0);
    }

    return modeCategories
      .map((category) => {
        const allowedItems = category.items;
        const rankedItems = filterAndRank(
          allowedItems,
          query,
          (item) => [
            item.name,
            item.description,
            item.id,
            ...item.views.map((view) => view.name),
          ],
          { threshold: 18 },
        );
        return {
          ...category,
          items: rankedItems,
        };
      })
      .filter((category) => category.items.length > 0);
  }, [searchQuery, modeCategories]);

  // Search results for top bar dropdown - fixed category field (was categoryName mismatch).
  // Gated on searchOpen so the (permission-filtered) ranking only runs when
  // the dropdown is actually visible.
  const searchResults = useMemo(() => {
    if (!searchOpen) return [];
    const cleanQuery = searchQuery.trim();
    if (!cleanQuery) return [];
    const allowed = getSearchNavItems().filter((item) => canViewItem(item));
    return filterAndRank(
      allowed,
      cleanQuery,
      (item) => [
        item.name,
        item.description,
        item.category || item.categoryName,
        item.id,
        ...(item.keywords || []),
      ],
      { threshold: 18, maxResults: 8 },
    );
  }, [searchOpen, searchQuery, canViewItem]);

  const handleLogout = async () => {
    await logout();
    navigate("/login");
  };

  const toggleSection = (sectionId) => {
    setExpandedSections((prev) => ({
      ...prev,
      [sectionId]: prev[sectionId] === false,
    }));
  };

  const workspaceViews =
    currentPage?.views.filter(
      (view) =>
        canViewItem(view) &&
        workspaceForLocation({ pathname: view.path }) === workspaceMode,
    ) ?? [];

  const renderNavItem = (item, _categoryColor) => {
    const active = item.id === currentPageId;

    return (
      <Link
        key={item.id}
        to={item.path}
        className={`group flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-xs md:text-sm font-medium transition-all duration-200 tap-feedback ${
          active
            ? "bg-gradient-to-r from-indigo-600 to-purple-600 text-white shadow-md shadow-indigo-500/25"
            : "text-gray-600 hover:bg-gray-100 hover:text-indigo-600 dark:text-gray-400 dark:hover:bg-gray-800/70 dark:hover:text-white"
        }`}
        aria-label={item.badge ? `${item.name} (${item.badge})` : item.name}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <item.icon className="w-4 h-4 md:w-5 md:h-5 flex-shrink-0" />
          <div className="truncate">
            <span className="truncate" title={item.name}>
              {item.name}
            </span>
            {item.badge && (
              <span className="ml-2 px-1.5 py-0.5 text-[11px] font-bold bg-gradient-to-r from-green-500 to-emerald-500 text-white rounded-full">
                {item.badge}
              </span>
            )}
          </div>
        </div>
        {active && (
          <div className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
        )}
      </Link>
    );
  };

  const renderCategory = (category) => {
    if (category.isTopLevel && category.items.length === 1) {
      return (
        <div key={category.id} className="mb-1.5">
          {renderNavItem(category.items[0], category.color)}
        </div>
      );
    }
    const isExpanded = expandedSections[category.id] !== false;
    const hasActiveChild = category.items.some(
      (item) => item.id === currentPageId,
    );

    return (
      <div key={category.id} className="mb-1.5">
        <button
          onClick={() => toggleSection(category.id)}
          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-xl text-xs md:text-sm font-semibold transition-all duration-200 tap-feedback ${
            hasActiveChild
              ? "bg-gray-100 text-indigo-700 dark:bg-gray-800/90 dark:text-white font-bold"
              : "text-gray-600 hover:bg-gray-50 hover:text-indigo-600 dark:text-gray-400 dark:hover:bg-gray-800/50 dark:hover:text-gray-200"
          }`}
          style={{
            borderLeft: hasActiveChild
              ? `3px solid ${category.color}`
              : "3px solid transparent",
          }}
          aria-label={category.name}
          aria-expanded={isExpanded}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-lg flex items-center justify-center shrink-0"
              style={{ background: `${category.color}20` }}
            >
              <category.icon
                className="w-3.5 h-3.5"
                style={{ color: category.color }}
              />
            </div>
            <span className="text-left truncate" title={category.name}>
              {category.name}
            </span>
          </div>
          <ChevronRight
            className={`w-3.5 h-3.5 text-gray-400 shrink-0 transition-transform duration-200 ${isExpanded ? "rotate-90 text-indigo-600 dark:text-indigo-400" : ""}`}
          />
        </button>

        {isExpanded && (
          <div
            className={`mt-1 ml-3 pl-3 border-l space-y-0.5 border-gray-200 dark:border-gray-800 transition-all duration-200`}
          >
            {category.items.map((item) => renderNavItem(item, category.color))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`flex h-screen transition-colors duration-200 bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-white overflow-hidden`}
    >
      {/* Command Palette (lazy) */}
      <Suspense fallback={null}>
        <CommandPalette
          canViewItem={canViewItem}
          isOpen={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
        />
      </Suspense>

      {/* Skip to main content */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[9999] focus:px-4 focus:py-2 focus:bg-indigo-600 focus:text-white focus:rounded-lg focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-white/60"
      >
        Skip to main content
      </a>

      {/* Mobile Overlay */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-40 md:hidden animate-fade-in transition-opacity"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar - Desktop */}
      <aside className="hidden md:flex flex-col w-64 lg:w-72 bg-white border-gray-200 dark:bg-gray-900 dark:border-gray-800 dot-matrix-surface transition-all duration-300 border-r shrink-0">
        {/* Workspace Toggle (replaces logo slot) */}
        <div className="dot-matrix-surface h-14 md:h-16 flex items-center px-3 border-b border-gray-200 dark:border-gray-800">
          <div
            role="group"
            aria-label="Admin workspace"
            className="relative grid flex-1 min-w-0 grid-cols-2 rounded-xl border border-gray-200/80 bg-gray-100 p-0.5 shadow-inner dark:border-gray-700/80 dark:bg-gray-800"
          >
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[10px] bg-white shadow-sm ring-1 ring-indigo-200/80 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-indigo-950 dark:ring-indigo-700/80 ${
                workspaceMode === CONTENT_BUILDER
                  ? "translate-x-full"
                  : "translate-x-0"
              }`}
            />
            {Object.entries(WORKSPACE_LABELS).map(([mode, label]) => {
              const active = mode === workspaceMode;
              const available =
                mode === MANAGEMENT ||
                workspaceCategories[mode].some(
                  ({ id }) => id !== "dashboard-main",
                );
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  disabled={!available && !active}
                  onClick={() => switchWorkspace(mode)}
                  className={`relative z-10 whitespace-nowrap rounded-[10px] px-2 py-1.5 text-[11px] lg:text-xs font-bold transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 ${
                    active
                      ? "text-indigo-700 dark:text-indigo-200"
                      : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Navigation */}
        <nav
          className="flex-1 px-2.5 py-3 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-300 dark:scrollbar-thumb-gray-800 scrollbar-track-transparent"
          aria-label="Sidebar navigation"
        >
          {filteredNav.map((category) => renderCategory(category))}
        </nav>
      </aside>

      {/* Sidebar - Mobile Drawer */}
      <aside
        id="admin-mobile-navigation"
        ref={mobileDrawer}
        aria-hidden={!mobileMenuOpen}
        inert={mobileMenuOpen ? undefined : ""}
        className={`
        fixed inset-y-0 left-0 z-50 w-72 sm:w-80 transform transition-transform duration-300 ease-out md:hidden border-r shadow-2xl
        bg-white text-gray-900 border-gray-200 dark:bg-gray-900 dark:text-white dark:border-gray-800 dot-matrix-surface flex flex-col
        ${mobileMenuOpen ? "translate-x-0" : "-translate-x-full"}
      `}
      >
        {/* Workspace Toggle (replaces logo slot on mobile) */}
        <div
          className={`dot-matrix-surface h-14 flex items-center justify-between gap-2 px-3 border-b border-gray-200 dark:border-gray-800`}
        >
          {mobileMenuOpen ? (
            <div
              role="group"
              aria-label="Mobile admin workspace"
              className="relative grid flex-1 min-w-0 grid-cols-2 rounded-xl border border-gray-200/80 bg-gray-100 p-0.5 shadow-inner dark:border-gray-700/80 dark:bg-gray-800"
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-0.5 left-0.5 w-[calc(50%-2px)] rounded-[10px] bg-white shadow-sm ring-1 ring-indigo-200/80 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none dark:bg-indigo-950 dark:ring-indigo-700/80 ${
                  workspaceMode === CONTENT_BUILDER
                    ? "translate-x-full"
                    : "translate-x-0"
                }`}
              />
              {Object.entries(WORKSPACE_LABELS).map(([mode, label]) => {
                const active = mode === workspaceMode;
                const available =
                  mode === MANAGEMENT ||
                  workspaceCategories[mode].some(
                    ({ id }) => id !== "dashboard-main",
                  );
                return (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={active}
                    disabled={!available && !active}
                    onClick={() => switchWorkspace(mode)}
                    className={`relative z-10 whitespace-nowrap rounded-[10px] px-2 py-1.5 text-xs font-bold transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 ${
                      active
                        ? "text-indigo-700 dark:text-indigo-200"
                        : "text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-100"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Logo
                containerSize="w-auto h-auto"
                iconSize="w-6 h-6"
                textSize="text-lg"
              />
            </div>
          )}
          <button
            onClick={() => setMobileMenuOpen(false)}
            className={`p-1.5 rounded-lg shrink-0 transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 tap-feedback`}
            aria-label="Close menu"
          >
            <X className={`w-5 h-5 text-gray-600 dark:text-gray-300`} />
          </button>
        </div>

        {/* Navigation */}
        <nav
          className="flex-1 px-3 py-3 overflow-y-auto scrollbar-thin"
          aria-label="Mobile navigation drawer"
        >
          {(mobileMoreOnly
            ? filteredNav
                .map((category) => ({
                  ...category,
                  items: category.items.filter(
                    (item) =>
                      !mobileLinks.some((shortcut) => shortcut.id === item.id),
                  ),
                }))
                .filter((category) => category.items.length)
            : filteredNav
          ).map(renderCategory)}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Bar */}
        <header
          className={`dot-matrix-surface h-14 md:h-16 flex-shrink-0 border-b flex items-center justify-between px-3 sm:px-4 md:px-6 transition-colors duration-200 bg-white border-gray-200 dark:bg-gray-900 dark:border-gray-800`}
        >
          {/* Left Section - Breadcrumbs / Page Title */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            {/* Mobile Menu Button */}
            <button
              onClick={() => {
                setMobileMoreOnly(false);
                setMobileMenuOpen(true);
              }}
              aria-controls="admin-mobile-navigation"
              aria-expanded={mobileMenuOpen}
              className={`p-1.5 sm:p-2 rounded-lg md:hidden hover:bg-gray-100 dark:hover:bg-gray-800 tap-feedback`}
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5 text-gray-500 dark:text-gray-400" />
            </button>

            {/* Page Title & Subtitle */}
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm sm:text-base md:text-lg font-black text-gray-900 dark:text-white truncate flex items-center gap-1.5 sm:gap-2">
                  {currentPage?.icon && (
                    <currentPage.icon className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  )}
                  <span className="truncate" title={pageTitle}>
                    {pageTitle}
                  </span>
                </h1>
                {currentPage?.description && (
                  <span
                    className="hidden lg:inline-block text-xs text-gray-500 dark:text-gray-400 font-medium truncate max-w-sm border-l border-gray-200 dark:border-gray-700 pl-2.5"
                    title={currentPage.description}
                  >
                    {currentPage.description}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Right Section - Actions & Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2 md:gap-3 flex-shrink-0">
            {/* Search Input - Desktop */}
            <div className="hidden md:block relative w-48 lg:w-64 shrink-0 admin-search-container">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              <input
                type="text"
                aria-label="Search admin pages"
                placeholder="Search pages... (/ or ⌘K)"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  if (!searchOpen) setSearchOpen(true);
                }}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && searchResults.length > 0) {
                    navigate(searchResults[0].path);
                    setSearchOpen(false);
                    setSearchQuery("");
                  } else if (e.key === "Escape") {
                    setSearchOpen(false);
                    setSearchQuery("");
                  }
                }}
                className={`w-full pl-9 pr-8 py-1.5 sm:py-2 border rounded-xl text-xs sm:text-sm focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 bg-gray-100/80 border-gray-200 text-gray-900 placeholder-gray-400 dark:bg-gray-800/80 dark:border-gray-700 dark:text-white dark:placeholder-gray-500 transition-all font-medium`}
              />
              {searchQuery && (
                <button
                  onClick={() => {
                    setSearchQuery("");
                    setSearchOpen(false);
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 rounded tap-feedback"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              {/* Search Results Dropdown */}
              {searchOpen && searchQuery && (
                <div
                  className={`absolute top-full right-0 mt-2 w-80 max-h-96 overflow-y-auto rounded-2xl border shadow-2xl z-50 bg-white border-gray-200 dark:bg-gray-900 dark:border-gray-800 animate-modal-pop`}
                  role="listbox"
                  aria-label="Search results"
                >
                  <div className="px-3 py-2 border-b border-gray-100 dark:border-gray-800 flex items-center justify-between text-[11px] font-bold text-gray-400">
                    <span>Navigation Results</span>
                    <button
                      onClick={() => {
                        setCommandPaletteOpen(true);
                        setSearchOpen(false);
                      }}
                      className="text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Open Full Palette
                    </button>
                  </div>
                  {searchResults.length > 0 ? (
                    <div className="p-1.5">
                      {searchResults.map((item) => {
                        const nameParts = getHighlightedParts(
                          item.name,
                          searchQuery,
                        );
                        return (
                          <Link
                            key={item.id || item.path}
                            to={item.path}
                            onClick={() => {
                              setSearchOpen(false);
                              setSearchQuery("");
                            }}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-xl transition-colors hover:bg-gray-100 dark:hover:bg-gray-800 tap-feedback`}
                          >
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center bg-indigo-50 dark:bg-indigo-900/30 text-indigo-600 dark:text-indigo-400 shrink-0`}
                            >
                              <item.icon className="w-4 h-4" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p
                                className={`text-xs sm:text-sm font-bold text-gray-900 dark:text-white truncate`}
                              >
                                {nameParts.map((p, pi) =>
                                  p.match ? (
                                    <mark
                                      key={pi}
                                      className="bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 rounded px-0.5 font-bold"
                                    >
                                      {p.text}
                                    </mark>
                                  ) : (
                                    <span key={pi}>{p.text}</span>
                                  ),
                                )}
                              </p>
                              {item.description && (
                                <p className="text-[11px] text-gray-500 dark:text-gray-400 truncate">
                                  {item.description}
                                </p>
                              )}
                            </div>
                            <ChevronRight className="w-3.5 h-3.5 text-gray-300 dark:text-gray-600 shrink-0" />
                          </Link>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 text-center text-gray-500 dark:text-gray-400 text-xs">
                      <p className="font-bold">
                        No results found for "{searchQuery}"
                      </p>
                      <button
                        onClick={() => {
                          setCommandPaletteOpen(true);
                          setSearchOpen(false);
                        }}
                        className="mt-2 text-indigo-600 dark:text-indigo-400 text-xs font-semibold underline"
                      >
                        Try full command palette (⌘K)
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Mobile Search Button */}
            <button
              onClick={() => setCommandPaletteOpen(true)}
              className="md:hidden p-2 rounded-xl text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 tap-feedback"
              aria-label="Open command search"
            >
              <Search className="w-4 h-4" />
            </button>

            {/* View Site Button - hidden when MAIN_SITE_URL is unset (fail closed) */}
            {MAIN_SITE_URL && (
              <a
                href={MAIN_SITE_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden lg:flex px-3 py-1.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-500 hover:to-purple-500 rounded-xl text-xs font-semibold text-white transition-all shadow-md shadow-indigo-500/25 shrink-0 items-center tap-feedback"
              >
                View Site
              </a>
            )}

            {/* Page Refresh Button */}
            <button
              onClick={handlePageRefresh}
              disabled={isRefreshing}
              className="p-2 rounded-xl transition-all focus:outline-none focus:ring-2 focus:ring-indigo-500 shrink-0 bg-gray-100 hover:bg-gray-200 text-gray-600 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-400 cursor-pointer tap-feedback"
              title="Refresh Current Page Data"
              aria-label="Refresh page data"
            >
              <RotateCw
                className={`w-4 h-4 transition-transform ${isRefreshing ? "animate-spin text-indigo-600 dark:text-indigo-400" : "hover:rotate-45"}`}
              />
            </button>

            {/* Theme Toggle */}
            <button
              onClick={toggleDarkMode}
              className={`p-2 rounded-xl transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-500 shrink-0 bg-gray-100 hover:bg-gray-200 text-gray-600 dark:bg-gray-800 dark:hover:bg-gray-700 dark:text-gray-400 tap-feedback`}
              aria-label="Toggle dark mode"
            >
              {isDarkMode ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {/* User Profile Dropdown */}
            <div className="relative admin-profile-dropdown shrink-0">
              <button
                onClick={() => setIsProfileOpen(!isProfileOpen)}
                className="flex items-center gap-1.5 hover:opacity-80 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/40 rounded-lg tap-feedback"
                aria-label="User profile menu"
                aria-expanded={isProfileOpen}
                aria-haspopup="true"
              >
                {hasValidAvatar ? (
                  <div
                    className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full overflow-hidden flex items-center justify-center shadow-sm border bg-gray-100 border-gray-200 dark:bg-gray-800 dark:border-gray-700`}
                  >
                    <img
                      src={getAvatarUrl(user.avatar)}
                      alt={`${user?.name || "User"} profile`}
                      className="w-full h-full object-cover"
                      onError={() => setAvatarFailed(user?.avatar)}
                    />
                  </div>
                ) : (
                  <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center font-bold text-xs text-white shadow-sm">
                    {getUserInitials()}
                  </div>
                )}
                <ChevronDown
                  className={`hidden sm:block w-3.5 h-3.5 transition-transform duration-200 ${isProfileOpen ? "rotate-180" : ""} text-gray-500 dark:text-gray-400`}
                />
              </button>

              {/* Profile Dropdown Menu */}
              {isProfileOpen && (
                <div
                  className={`absolute right-0 top-full mt-2 w-60 sm:w-64 rounded-2xl shadow-2xl overflow-hidden z-[100] border bg-white border-gray-200 dark:bg-gray-900 dark:border-gray-800 animate-modal-pop`}
                >
                  {/* User Info Header */}
                  <div
                    className={`p-3.5 border-b border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-800/50`}
                  >
                    <div
                      className={`font-bold text-xs sm:text-sm truncate text-gray-900 dark:text-white`}
                    >
                      {user?.name || "Admin User"}
                    </div>
                    <div
                      className={`text-[11px] truncate mt-0.5 text-gray-500 dark:text-gray-400`}
                    >
                      {user?.email || "admin"}
                    </div>
                    {user?.hasProPass && (
                      <span className="inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 bg-amber-500/20 text-amber-500 text-[10px] font-bold rounded-full border border-amber-500/30">
                        <Crown className="w-3 h-3" /> PRO Member
                      </span>
                    )}
                  </div>

                  {/* Menu Items */}
                  <div className={`py-1.5 bg-white dark:bg-gray-900`}>
                    {MAIN_SITE_URL && (
                      <>
                        <a
                          href={MAIN_SITE_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`flex items-center gap-2.5 px-3.5 py-2 transition-colors text-xs sm:text-sm text-gray-700 hover:bg-gray-100 hover:text-indigo-600 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white`}
                          onClick={() => setIsProfileOpen(false)}
                        >
                          <LayoutDashboard
                            className={`w-4 h-4 text-gray-400 dark:text-gray-500`}
                          />
                          Main Site
                        </a>
                        <a
                          href={`${MAIN_SITE_URL}/profile`}
                          className={`flex items-center gap-2.5 px-3.5 py-2 transition-colors text-xs sm:text-sm text-gray-700 hover:bg-gray-100 hover:text-indigo-600 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white`}
                          onClick={() => setIsProfileOpen(false)}
                        >
                          <User
                            className={`w-4 h-4 text-gray-400 dark:text-gray-500`}
                          />
                          My Profile
                        </a>
                        <a
                          href={`${MAIN_SITE_URL}/analysis`}
                          className={`flex items-center gap-2.5 px-3.5 py-2 transition-colors text-xs sm:text-sm text-gray-700 hover:bg-gray-100 hover:text-indigo-600 dark:text-gray-300 dark:hover:bg-gray-800 dark:hover:text-white`}
                          onClick={() => setIsProfileOpen(false)}
                        >
                          <BarChart3
                            className={`w-4 h-4 text-gray-400 dark:text-gray-500`}
                          />
                          My Analytics
                        </a>
                      </>
                    )}
                  </div>

                  {/* Logout */}
                  <div
                    className={`border-t py-1 border-gray-200 dark:border-gray-800`}
                  >
                    <button
                      onClick={() => {
                        handleLogout();
                        setIsProfileOpen(false);
                      }}
                      className={`flex items-center gap-2.5 w-full px-3.5 py-2 text-left transition-colors text-xs sm:text-sm text-red-600 hover:bg-red-50 hover:text-red-700 dark:text-red-400 dark:hover:bg-red-500/10 dark:hover:text-red-300 font-medium`}
                    >
                      <LogOut className="w-4 h-4" />
                      Logout
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Page Content with fluid transitive animations */}
        <main
          id="main-content"
          className={`flex-1 overflow-y-auto pb-[calc(env(safe-area-inset-bottom,0px)+4rem)] md:pb-6 bg-[#F5F7FB] dark:bg-slate-950 dot-matrix-surface`}
          tabIndex={-1}
        >
          {workspaceViews.length > 1 && (
            <nav
              aria-label={`${currentPage.name} views`}
              className="flex flex-wrap gap-2 border-b border-gray-200 bg-white px-4 py-2 dark:border-gray-800 dark:bg-gray-900"
            >
              {workspaceViews.map((view) => {
                const selected = matchesNavPath(view.path, location.pathname);
                return (
                  <Link
                    key={view.id}
                    to={view.path}
                    aria-current={selected ? "page" : undefined}
                    className={`rounded-lg px-3 py-2 text-sm font-medium ${
                      selected
                        ? "bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-200"
                        : "text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800"
                    }`}
                  >
                    {view.name}
                  </Link>
                );
              })}
            </nav>
          )}
          <Suspense
            fallback={
              <div
                className="flex items-center justify-center min-h-[50vh] p-6"
                role="status"
                aria-label="Loading page"
              >
                <div className="w-8 h-8 rounded-full border-2 border-indigo-200 dark:border-indigo-900 border-t-indigo-600 dark:border-t-indigo-400 animate-spin" />
              </div>
            }
          >
            <PageTransition key={`${location.pathname}-${refreshKey}`}>
              <Outlet
                key={refreshKey}
                context={{
                  refreshKey,
                  isRefreshing,
                  isContentBuilder: workspaceMode === CONTENT_BUILDER,
                  canViewItem,
                  triggerRefresh: handlePageRefresh,
                }}
              />
            </PageTransition>
          </Suspense>
        </main>
      </div>

      <Suspense fallback={null}>
        <AdminBottomNav
          currentPageId={currentPageId}
          links={mobileLinks}
          moreOpen={mobileMenuOpen && mobileMoreOnly}
          onMore={
            modeCategories
              .flatMap(({ items }) => items)
              .some((item) => !mobileLinks.some((link) => link.id === item.id))
              ? () => {
                  setMobileMoreOnly(true);
                  setMobileMenuOpen((open) => !(open && mobileMoreOnly));
                }
              : undefined
          }
        />
      </Suspense>
    </div>
  );
}
