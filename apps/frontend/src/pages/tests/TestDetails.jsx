import { useParams, Link, useNavigate, useLocation } from "react-router-dom";
import { logger } from "@trstprep/shared-config";

import { useState, useEffect, useRef, useMemo, memo } from "react";
import { Helmet } from "react-helmet-async";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Star,
  Users,
  Clock,
  FileText,
  Trophy,
  Crown,
  ChevronDown,
  ArrowRight,
  ChevronRight,
  ChevronLeft,
  Medal,
  Flame,
  Target,
  BarChartBig,
  MoreVertical,
  Trash2,
} from "lucide-react";
import { useConfirm } from "../../shared/components/common/ConfirmModal";
import { TestCard } from "../../shared/components";
import EmptyState from "../../shared/components/ui/EmptyState";
import TestDetailsSidebar from "./components/TestDetailsSidebar";
import { useAuth } from "../../shared/providers/AuthContext";
import {
  getTestSeriesById,
  getTestsBySeriesId,
  getTestSeries,
  getTopPerformers,
  getExamCategories,
  getExams,
  getTestCategories,
  getUserAnalytics,
  userAPI,
} from "../../shared/lib/dataService";
import api from "../../shared/lib/api";
import { toast } from "react-hot-toast";

import {
  hasLegacyEnrolledSeriesIds,
  isSeriesEnrolled,
  invalidateDashboardCache,
} from "../../shared/lib/enrollment.js";
import {
  checkIsLive,
  checkIsLiveExpired,
  checkIsQuiz,
  checkIsPermanentTest,
  checkIsComingSoon,
  getPublicScheduledEventEnd,
  LIVE_CATEGORY_IDS,
  isPublishedCatalogTest,
} from "../../shared/utils/testClassification";
import {
  buildCategoryTree,
  permanentCatalogCategories,
  canFilterPypYear,
  getPypRecruitmentYear,
  getPypYears,
  getSeriesCategoryLevels,
  isFullPaperPypCategory,
  createMembershipMatcher,
  MAX_CATEGORY_DEPTH,
  resolveSelectedNode,
} from "../../shared/utils/testCategoryMembership";
import { getTestAccessType } from "../../shared/utils/entitlement";
import {
  getSeriesCompletedCount,
  seriesMatches,
} from "../../shared/lib/testSeriesStats.js";
import {
  getErrorMessage,
  getErrorDetails,
} from "../../shared/lib/apiClient.js";

const SCHEDULED_EVENT_TAB = "__scheduled-events";

const identifierKeys = (...values) =>
  values
    .filter((value) => value !== undefined && value !== null && value !== "")
    .map((value) => String(value).trim().toLowerCase())
    .filter(Boolean);

const hasMatchingIdentifier = (values, candidates) => {
  const candidateSet = new Set(identifierKeys(...candidates));
  return identifierKeys(...values).some((value) => candidateSet.has(value));
};

function TestDetails() {
  const { seriesId, examSlug } = useParams();
  const location = useLocation();
  const { user } = useAuth();
  const accountKey = user?.id ?? user?._id ?? null;
  return (
    <TestDetailsContent
      key={JSON.stringify([seriesId, examSlug, location.pathname, accountKey])}
    />
  );
}

function TestDetailsContent() {
  const routeParams = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { seriesId, examSlug } = routeParams;
  const isMyView = seriesId === "my" || location.pathname.endsWith("/my");

  const { user, refreshUser, authResolved, loading: authLoading } = useAuth();
  const { confirm, ConfirmDialog } = useConfirm();

  const [allStages, setAllStages] = useState([]);
  const [isEnrolling, setIsEnrolling] = useState(false);

  // Query to fetch user attempts
  const { data: attemptRows = [] } = useQuery({
    queryKey: ["user-attempts", user?.id ?? user?._id],
    queryFn: async () => {
      const response = await userAPI.getAttempts({ dedup: false });
      return response.data || { data: [] };
    },
    select: (history) => Array.isArray(history) ? history : history?.data ?? [],
    enabled: !!user,
    staleTime: 1000 * 60,
  });

  // Query to fetch incomplete attempts
  const { data: incompleteAttempts = [] } = useQuery({
    queryKey: ["user-incomplete-attempts", user?.id],
    queryFn: async () => {
      const response = await userAPI.getIncompleteAttempts();
      return response.data?.data || [];
    },
    enabled: !!user,
    staleTime: 1000 * 30,
  });

  const [showDropdownMenu, setShowDropdownMenu] = useState(false);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState(false);

  // Category navigation is a path of selected keys, root first. The
  // taxonomy is recursive, so depth is bounded only by MAX_CATEGORY_DEPTH.
  const [requestedCategoryPath, setCategoryPath] = useState([]);
  const [selectedPypYear, setSelectedPypYear] = useState("all");
  const [activeStage, setActiveStage] = useState("all"); // 'all' or stage-slug
  const [series, setSeries] = useState(null);
  const [tests, setTests] = useState([]);
  const [suggestedSeries, setSuggestedSeries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [catalogLoadError, setCatalogLoadError] = useState(false);
  const [loadRevision, setLoadRevision] = useState(0);
  const [animateKey, setAnimateKey] = useState(0);
  const [categoryCounts, setCategoryCounts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [allTestCategories, setAllTestCategories] = useState([]);
  const [_exams, setExams] = useState([]);
  const [userStats, setUserStats] = useState(null);
  const [rankings, setRankings] = useState([]);
  const [rankingsLoading, setRankingsLoading] = useState(true);
  const [currentPage, setCurrentPage] = useState(1);

  useEffect(() => {
    if (!user) return;

    // Only refresh once on mount if user has legacy enrolled series format
    if (hasLegacyEnrolledSeriesIds(user.enrolledSeries)) {
      refreshUser();
    }
  }, []);

  // Get stages linked to this test series

  // Get stages linked to this test series
  const seriesStages = useMemo(() => {
    if (!allStages || !allStages.length) return [];

    // Normalize series.stages (could be array of numbers, strings, or object IDs)
    let rawStages =
      series?.stages ?? series?.stageIds ?? series?.stage_ids ?? [];
    if (typeof rawStages === "string") {
      try {
        rawStages = JSON.parse(rawStages);
      } catch {
        rawStages = rawStages
          .replace(/[{}]/g, "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      }
    }
    if (!Array.isArray(rawStages)) {
      rawStages = [rawStages].filter(Boolean);
    }

    if (series?.stage_id) rawStages.push(series.stage_id);
    if (series?.stageId) rawStages.push(series.stageId);

    const stageIdSet = new Set(rawStages.map(String));

    // 1. Try matching with series stages array
    if (stageIdSet.size > 0) {
      const matched = allStages.filter(
        (s) =>
          stageIdSet.has(String(s._id)) ||
          stageIdSet.has(String(s.id)) ||
          stageIdSet.has(String(s.order)) ||
          stageIdSet.has(String(s.slug)) ||
          (s.public_id && stageIdSet.has(String(s.public_id))) ||
          (s.publicId && stageIdSet.has(String(s.publicId))),
      );
      if (matched.length > 0) return matched;
    }

    // 2. Extract stages present from tests array of this series
    if (Array.isArray(tests) && tests.length > 0) {
      const presentStageIds = new Set();
      tests.forEach((t) => {
        if (t.stageId) presentStageIds.add(String(t.stageId));
        if (t.stage_id) presentStageIds.add(String(t.stage_id));
        if (t.stage) presentStageIds.add(String(t.stage));
        if (Array.isArray(t.stageIds))
          t.stageIds.forEach((id) => presentStageIds.add(String(id)));
        if (Array.isArray(t.stage_ids))
          t.stage_ids.forEach((id) => presentStageIds.add(String(id)));
      });
      if (presentStageIds.size > 0) {
        const matched = allStages.filter(
          (s) =>
            presentStageIds.has(String(s._id)) ||
            presentStageIds.has(String(s.id)) ||
            presentStageIds.has(String(s.slug)),
        );
        if (matched.length > 0) return matched;
      }
    }

    // 3. Fallback: filter by exam / category
    if (series) {
      const examIdentifier = String(
        series.examId || series.exam_id || series.category || "",
      ).toLowerCase();
      const linked = allStages.filter((s) => {
        if (Array.isArray(s.examIds)) {
          return s.examIds.some(
            (eid) =>
              String(eid).toLowerCase() === examIdentifier ||
              examIdentifier.includes(String(eid).toLowerCase()),
          );
        }
        return false;
      });
      if (linked.length > 0) return linked;
    }

    // 4. Default: return all active stages
    return allStages.filter(
      (s) => s.isActive !== false && s.is_active !== false,
    );
  }, [series, allStages, tests]);

  // Calculate dynamic stage options based on the series exam/stages
  const stageOptions = useMemo(() => {
    const baseOptions = [{ key: "all", label: "All Stages", icon: Target }];
    if (!allStages || !allStages.length) return baseOptions;

    const stagesToUse =
      seriesStages && seriesStages.length > 0 ? seriesStages : allStages;

    const dynamicOptions = stagesToUse
      .filter((s) => s.isActive !== false && s.is_active !== false)
      .sort(
        (a, b) =>
          (a.order || a.displayOrder || 0) - (b.order || b.displayOrder || 0),
      )
      .map((s) => ({
        key: s.slug || String(s.id || s._id),
        label: s.name,
        icon: s.icon ? () => <span>{s.icon}</span> : BarChartBig,
      }));

    return [...baseOptions, ...dynamicOptions];
  }, [allStages, seriesStages]);

  // Horizontal scroll refs for sub-tabs
  const subTabsRef = useRef(null);
  const categoryTabsRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);
  const [startX, setStartX] = useState(0);
  const [scrollLeft, setScrollLeft] = useState(0);

  const isUserPro = Boolean(
    user?.isProUser ||
    user?.isPro ||
    user?.role === "admin" ||
    (user?.passType && user.passType !== "free"),
  );
  const isSeriesPro = Boolean(series?.isPro || series?.is_pro);

  const isEnrolled = useMemo(() => {
    if (!user || !series) return false;
    return isSeriesEnrolled(user, series, [seriesId]);
  }, [user, series, seriesId]);

  const handleEnroll = async () => {
    if (!user) {
      navigate("/login", { state: { backgroundLocation: location } });
      return;
    }

    if (isSeriesPro && !isUserPro) {
      navigate("/pass");
      return;
    }

    // Use slug for API call (backend supports both slug and numeric ID)
    const seriesIdentifier = series?.slug || series?._id || series?.id;
    if (!seriesIdentifier) {
      toast.error("Unable to enroll: Series identifier not found");
      return;
    }

    // Check if already enrolled BEFORE making API call
    if (isEnrolled) {
      // Already enrolled, no need to call API
      return;
    }

    // Prevent duplicate requests
    if (isEnrolling) return;

    setIsEnrolling(true);
    try {
      const response = await api.post(`/api/users/enroll/${seriesIdentifier}`);
      if (response.data.success) {
        await refreshUser();
        invalidateDashboardCache();
        if (!response.data.alreadyEnrolled) {
          toast.success("Successfully enrolled in this test series!");
        }
      }
    } catch (err) {
      logger.error("Enrollment error:", err);
      if (
        getErrorDetails(err)?.requiresPro ||
        getErrorDetails(err)?.code === "PRO_REQUIRED"
      ) {
        navigate("/pass");
        return;
      }
      const message = getErrorMessage(err) || "";
      if (
        message.includes("Already enrolled") ||
        message.includes("already enrolled")
      ) {
        toast("You are already enrolled in this test series");
      } else {
        toast.error(`Failed to enroll: ${message || "Please try again."}`);
      }
    } finally {
      setIsEnrolling(false);
    }
  };

  const handleUnenroll = async () => {
    if (!user) return;

    const seriesIdentifier = series?.slug || series?._id || series?.id;
    if (!seriesIdentifier) {
      toast.error("Unable to unenroll: Series identifier not found");
      return;
    }

    const ok = await confirm({
      title: "Unenroll from Test Series",
      message:
        "Are you sure you want to unenroll from this test series? All your previous attempt history and progress for this series will be completely deleted.",
      danger: true,
      confirmLabel: "Unenroll & Reset Progress",
    });
    if (!ok) return;

    try {
      const response = await api.delete(
        `/api/users/unenroll/${seriesIdentifier}`,
      );
      if (response.data.success) {
        await refreshUser();
        invalidateDashboardCache();
        setUserStats(null);
        setSeries((prev) => (prev ? { ...prev, isEnrolled: false } : prev));
        toast.success(
          "Successfully unenrolled! All previous attempt history has been deleted.",
        );
      }
    } catch (err) {
      logger.error("Unenroll error:", err);
      const message = getErrorMessage(err) || "";
      toast.error(`Failed to unenroll: ${message || "Please try again."}`);
    }
  };

  // Horizontal scroll handlers for touch and mouse drag
  const _handleMouseDown = (e) => {
    if (!subTabsRef.current) return;
    setIsDragging(true);
    setStartX(e.pageX - subTabsRef.current.offsetLeft);
    setScrollLeft(subTabsRef.current.scrollLeft);
  };

  const _handleMouseLeave = () => {
    setIsDragging(false);
  };

  const _handleMouseUp = () => {
    setIsDragging(false);
  };

  const _handleMouseMove = (e) => {
    if (!isDragging || !subTabsRef.current) return;
    e.preventDefault();
    const x = e.pageX - subTabsRef.current.offsetLeft;
    const walk = (x - startX) * 2;
    subTabsRef.current.scrollLeft = scrollLeft - walk;
  };

  // Horizontal scroll handlers for category tabs
  const _handleCategoryMouseDown = (e) => {
    if (!categoryTabsRef.current) return;
    setIsDragging(true);
    setStartX(e.pageX - categoryTabsRef.current.offsetLeft);
    setScrollLeft(categoryTabsRef.current.scrollLeft);
  };

  const _handleCategoryMouseLeave = () => {
    setIsDragging(false);
  };

  const _handleCategoryMouseUp = () => {
    setIsDragging(false);
  };

  const _handleCategoryMouseMove = (e) => {
    if (!isDragging || !categoryTabsRef.current) return;
    e.preventDefault();
    const x = e.pageX - categoryTabsRef.current.offsetLeft;
    const walk = (x - startX) * 2;
    categoryTabsRef.current.scrollLeft = scrollLeft - walk;
  };

  // Schedule changes while the page stays open must expire the event tab.
  const [eventClock, setEventClock] = useState(() => Date.now());
  const scheduledEventTests = useMemo(() => {
    const now = Math.max(eventClock, Date.now());
    return tests.filter(
      (test) => getPublicScheduledEventEnd(test, now) !== null,
    );
  }, [tests, eventClock]);
  useEffect(() => {
    if (!scheduledEventTests.length) return;
    const nextEnd = Math.min(
      ...scheduledEventTests.map(
        (test) => getPublicScheduledEventEnd(test, eventClock) ?? Infinity,
      ),
    );
    if (!Number.isFinite(nextEnd)) return;
    const timer = setTimeout(
      () => setEventClock(Date.now()),
      Math.min(2_147_483_647, Math.max(1, nextEnd - Date.now() + 1)),
    );
    return () => clearTimeout(timer);
  }, [scheduledEventTests, eventClock]);

  // First, filter tests by stage only (this will be used for category computation)
  // Only show published/active tests to users (never draft/archived)
  const visibleTests = useMemo(() => {
    return tests.filter(
      (test) => isPublishedCatalogTest(test) && checkIsPermanentTest(test),
    );
  }, [tests]);

  const eligibleStageTests = useMemo(
    () => [...visibleTests, ...scheduledEventTests],
    [visibleTests, scheduledEventTests],
  );
  const stageFilteredCatalog = useMemo(() => {
    if (!activeStage || activeStage === "all") {
      return eligibleStageTests;
    }

    const stage = allStages.find(
      (s) =>
        s.slug === activeStage ||
        String(s.id) === activeStage ||
        String(s._id) === activeStage,
    );
    if (!stage) return eligibleStageTests;

    const targetId = String(stage.id || stage._id);
    const targetDbId = String(stage._id || stage.id);
    const stageName = String(stage.name || "").toLowerCase();
    const stageSlug = String(stage.slug || "").toLowerCase();

    return eligibleStageTests.filter((test) => {
      const testStageId = String(test.stageId ?? test.stage_id ?? "");
      const testStageIds = (
        Array.isArray(test.stageIds)
          ? test.stageIds
          : Array.isArray(test.stage_ids)
            ? test.stage_ids
            : []
      ).map(String);
      const testTier = String(test.tier || "").toLowerCase();
      const testTitle = String(test.title || "").toLowerCase();
      const testCategory = String(test.category || "").toLowerCase();
      const testSubCategory = String(
        test.subCategory || test.subcategory || "",
      ).toLowerCase();
      const testTags = (Array.isArray(test.tags) ? test.tags : []).map((t) =>
        String(t).toLowerCase(),
      );

      // Direct stage ID matching
      if (
        testStageId &&
        (testStageId === targetId || testStageId === targetDbId)
      )
        return true;
      if (testStageIds.includes(targetId) || testStageIds.includes(targetDbId))
        return true;
      if (testTier && (testTier === stageName || testTier === stageSlug))
        return true;

      // Stage semantic matching (Tier 1 / Tier 2 / CBT 1 / CBT 2)
      if (
        stageSlug.includes("tier-1") ||
        stageSlug.includes("tier-i") ||
        stageName.includes("tier 1") ||
        stageName.includes("tier i")
      ) {
        if (
          testTags.includes("tier-1") ||
          testTags.includes("tier-i") ||
          testTags.includes("tier1")
        )
          return true;
        if (
          /\btier[- ]?(1|i)\b/i.test(testTitle) ||
          /\btier[- ]?(1|i)\b/i.test(testCategory) ||
          /\btier[- ]?(1|i)\b/i.test(testSubCategory)
        )
          return true;
      }

      if (
        stageSlug.includes("tier-2") ||
        stageSlug.includes("tier-ii") ||
        stageName.includes("tier 2") ||
        stageName.includes("tier ii")
      ) {
        if (
          testTags.includes("tier-2") ||
          testTags.includes("tier-ii") ||
          testTags.includes("tier2")
        )
          return true;
        if (
          /\btier[- ]?(2|ii)\b/i.test(testTitle) ||
          /\btier[- ]?(2|ii)\b/i.test(testCategory) ||
          /\btier[- ]?(2|ii)\b/i.test(testSubCategory)
        )
          return true;
      }

      if (
        stageSlug.includes("cbt-1") ||
        stageName.includes("cbt 1") ||
        stageName.includes("cbt-1")
      ) {
        if (testTags.includes("cbt-1") || testTags.includes("cbt1"))
          return true;
        if (/\bcbt[- ]?1\b/i.test(testTitle)) return true;
      }

      if (
        stageSlug.includes("cbt-2") ||
        stageName.includes("cbt 2") ||
        stageName.includes("cbt-2")
      ) {
        if (testTags.includes("cbt-2") || testTags.includes("cbt2"))
          return true;
        if (/\bcbt[- ]?2\b/i.test(testTitle)) return true;
      }

      return false;
    });
  }, [eligibleStageTests, activeStage, allStages]);

  const stageFilteredTests = useMemo(
    () => stageFilteredCatalog.filter(checkIsPermanentTest),
    [stageFilteredCatalog],
  );
  const { enabledLiveCategory, enabledQuizCategory } = useMemo(() => {
    const enabled = allTestCategories.filter(
      (cat) => cat.isActive !== false && cat.is_active !== false,
    );
    return {
      enabledLiveCategory: enabled.some(
        (cat) =>
          LIVE_CATEGORY_IDS.has(Number(cat.id ?? cat._id)) ||
          /(^|[^a-z])live([^a-z]|$)/i.test(
            `${cat.slug ?? ""} ${cat.name ?? ""}`,
          ),
      ),
      enabledQuizCategory: enabled.some((cat) =>
        /(^|[^a-z])quiz(?:zes)?([^a-z]|$)/i.test(
          `${cat.slug ?? ""} ${cat.name ?? ""}`,
        ),
      ),
    };
  }, [allTestCategories]);
  const stageEvents = useMemo(
    () =>
      stageFilteredCatalog.filter((test) =>
        checkIsQuiz(test)
          ? enabledQuizCategory
          : checkIsLive(test) && enabledLiveCategory,
      ),
    [stageFilteredCatalog, enabledLiveCategory, enabledQuizCategory],
  );
  const showingEvents =
    stageEvents.length > 0 && requestedCategoryPath[0] === SCHEDULED_EVENT_TAB;
  const queryClient = useQueryClient();
  const [registeringEvent, setRegisteringEvent] = useState(null);
  const { data: eventRegistrations = [] } = useQuery({
    queryKey: ["live-registrations", user?.id],
    queryFn: async () => {
      const response = await api.get("/api/live-tests/registrations");
      return response.data?.data || [];
    },
    enabled: Boolean(user) && stageEvents.length > 0,
    staleTime: 60_000,
  });
  const eventRegistered = (test) =>
    eventRegistrations.some((row) => {
      const sessionId = test.liveTestId ?? test.live_test_id;
      if (sessionId)
        return (
          String(row.live_session_id ?? row.liveSessionId) === String(sessionId)
        );
      return hasMatchingIdentifier(
        [row.id, row.public_id, row.slug, row.test_id],
        [test.id, test._id, test.public_id, test.slug],
      );
    });
  const registerForEvent = async (test) => {
    if (!user) {
      navigate("/login", { state: { from: location.pathname } });
      return;
    }
    const id =
      test.liveTestId ??
      test.live_test_id ??
      test.public_id ??
      test.id ??
      test._id;
    if (!id || registeringEvent !== null) return;
    setRegisteringEvent(String(id));
    try {
      await api.post(
        `/api/live-tests/${encodeURIComponent(String(id))}/register`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["live-registrations", user.id],
      });
      toast.success("Registration confirmed");
    } catch (error) {
      toast.error(getErrorMessage(error) || "Could not register");
    } finally {
      setRegisteringEvent(null);
    }
  };

  // All permanent catalog rows use the same visibility boundary.
  const permanentTests = useMemo(
    () => visibleTests.filter((test) => !checkIsComingSoon(test)),
    [visibleTests],
  );

  // The full series list is loaded before rendering; server aggregate is
  // authoritative for the permanent count (including zero or > list cap).
  const totalPermanentTests =
    series?.permanentTests ??
    series?.totalTests ??
    series?.total_tests ??
    permanentTests.length;
  const permanentFreeTestsCount =
    series?.freeTests ??
    series?.free_tests ??
    permanentTests.filter((t) => getTestAccessType(t) === "FREE").length;

  // Count only completed, still-public permanent papers in this series,
  // rather than historical attempts on quizzes, live tests or retired papers.
  const progressPercentage = useMemo(() => {
    if (!series || !user || totalPermanentTests <= 0) return 0;
    const enrolled = (
      Array.isArray(user.enrolledSeries) ? user.enrolledSeries : []
    ).find(
      (row) => row && typeof row === "object" && seriesMatches(row, series),
    );
    const done = getSeriesCompletedCount(
      {
        ...series,
        permanentCompletedTests:
          enrolled?.permanentCompletedTests ??
          enrolled?.permanent_completed_tests ??
          series.permanentCompletedTests,
      },
      attemptRows,
      permanentTests,
    );
    return Math.min(100, Math.round((done / totalPermanentTests) * 100));
  }, [series, user, totalPermanentTests, attemptRows, permanentTests]);

  // Category tree for the active series.
  //
  // Membership is ID-exact: a test belongs to its `test_category_id` leaf and
  // to every ancestor of that leaf, nothing else. The previous implementation
  // fuzzy-matched ids/slugs/names/year substrings across ~20 test fields, which
  // let non-PYP rows carrying `tests.year` (all 30 Full Mock Tests of
  // rrb-ntpc-2026 have year = 2026) leak into PYPs / Year Based / 2026 and
  // inflate those tabs to 179 instead of 149. Counts and the visible list are
  // both derived from this one closure so a tab can never disagree with the
  // rows under it. See shared/utils/testCategoryMembership.js.
  const categoryTreeState = useMemo(() => {
    if (!allTestCategories.length) return { roots: [], index: null };
    return buildCategoryTree({
      categories: permanentCatalogCategories(allTestCategories),
      tests: stageFilteredTests.filter((test) => !checkIsComingSoon(test)),
      isFreeTest: (t) => getTestAccessType(t) === "FREE",
    });
  }, [stageFilteredTests, allTestCategories]);

  // Roots keyed by slug for the existing lookup/tab APIs.
  const computedCategories = useMemo(() => {
    const map = {};
    for (const root of categoryTreeState.roots) map[root.key] = root;
    return map;
  }, [categoryTreeState]);

  // Resolve navigation in the same render as the category tree, not a
  // post-render effect. Default to a populated root if one exists; an
  // explicitly selected empty root or year must still remain selectable.
  const categoryPath = useMemo(() => {
    const roots = categoryTreeState.roots;
    if (!roots.length) return [];
    const root =
      roots.find((node) => node.key === requestedCategoryPath[0]) ??
      roots.find((node) => node.count > 0) ??
      roots[0];
    const path = [root.key];
    // A removed root must not apply its old child selection to a new root.
    if (root.key !== requestedCategoryPath[0]) return path;
    let node = root;
    for (
      let depth = 1;
      depth < requestedCategoryPath.length && depth < MAX_CATEGORY_DEPTH;
      depth += 1
    ) {
      const child = node.children?.find(
        (item) => item.key === requestedCategoryPath[depth],
      );
      if (!child) break;
      path.push(child.key);
      node = child;
    }
    return path;
  }, [categoryTreeState.roots, requestedCategoryPath]);

  // One tab row per selected level plus the next level of children. This
  // replaces the four hard-coded layers, so a taxonomy deeper than four keeps
  // rendering instead of silently stopping.
  const categoryLevels = useMemo(
    () => getSeriesCategoryLevels(computedCategories, categoryPath),
    [computedCategories, categoryPath],
  );
  const selectedRoot = computedCategories[categoryPath[0]];
  const selectedBranch = selectedRoot?.children?.find(
    (child) => child.key === categoryPath[1],
  );
  const isFullPaperPypBranch =
    selectedRoot?.key === "pyps" && isFullPaperPypCategory(selectedBranch);

  // The deepest node selected in the category navigation, resolved against the
  // tree that produced the tab counts — so the filtered list and the counts
  // always come from the same closure.
  //
  // A selection that no longer resolves falls back to the first root. It must
  // NOT degrade to "match everything": the previous `activeAllowedCategoryIds`
  // returned `[]` in that situation and `testBelongsToActiveCategory` treated an
  // empty allow-list as "allow all", silently disabling the filter and dumping
  // the entire series into whichever tab was highlighted.
  const activeCategoryNode = useMemo(() => {
    return resolveSelectedNode({
      roots: categoryTreeState.roots,
      path: categoryPath,
    });
  }, [categoryTreeState.roots, categoryPath]);

  const testBelongsToActiveCategory = useMemo(() => {
    if (!categoryTreeState.index) return () => false;
    return createMembershipMatcher({
      index: categoryTreeState.index,
      node: activeCategoryNode,
    });
  }, [categoryTreeState.index, activeCategoryNode]);

  const categoryTests = useMemo(
    () => stageFilteredTests.filter(testBelongsToActiveCategory),
    [stageFilteredTests, testBelongsToActiveCategory],
  );
  const showPypYears = canFilterPypYear(selectedRoot, selectedBranch);
  const pypYears = useMemo(
    () => (showPypYears ? getPypYears(categoryTests) : []),
    [categoryTests, showPypYears],
  );
  const activePypYear = pypYears.includes(selectedPypYear)
    ? selectedPypYear
    : "all";
  const filteredTests = useMemo(
    () =>
      activePypYear === "all"
        ? categoryTests
        : categoryTests.filter(
            (test) => getPypRecruitmentYear(test) === activePypYear,
          ),
    [categoryTests, activePypYear],
  );

  // Most recently active paused / in-progress attempt for THIS specific series and active category
  const categoryResumeTest = useMemo(() => {
    if (
      !user ||
      incompleteAttempts.length === 0 ||
      !series ||
      filteredTests.length === 0
    )
      return null;
    const currentSeriesIdentifiers = [
      series._id,
      series.id,
      series.dbId,
      series.publicId,
      series.public_id,
    ];
    const currentSeriesSlug = series.slug;

    // Set of test IDs that the user has already completed
    const completedTestIds = new Set(
      attemptRows
        .filter(
          (a) =>
            String(a.status).toLowerCase() === "completed" ||
            a.isCompleted ||
            a.is_completed,
        )
        .flatMap((a) =>
          identifierKeys(
            a.testId,
            a.test_id,
            a.testPublicId,
            a.test_public_id,
            a.testUuid,
            a.test_uuid,
            a.testSlug,
            a.test_slug,
          ),
        ),
    );

    const seriesIncomplete = incompleteAttempts.filter((attempt) => {
      const matchSeries =
        hasMatchingIdentifier(
          [
            attempt.seriesId,
            attempt.series_id,
            attempt.seriesPublicId,
            attempt.series_public_id,
          ],
          currentSeriesIdentifiers,
        ) ||
        hasMatchingIdentifier(
          [attempt.seriesSlug, attempt.series_slug],
          [currentSeriesSlug],
        );
      const isPausedOrInProgress =
        attempt.status === "PAUSED" ||
        attempt.status === "IN_PROGRESS" ||
        attempt.status === "in_progress" ||
        attempt.status === "paused" ||
        !attempt.status;

      const attemptTestIdentifiers = identifierKeys(
        attempt.testId,
        attempt.test_id,
        attempt.testPublicId,
        attempt.test_public_id,
        attempt.testUuid,
        attempt.test_uuid,
        attempt.testSlug,
        attempt.test_slug,
      );
      const isCompletedTest = attemptTestIdentifiers.some((id) =>
        completedTestIds.has(id),
      );
      const hasAnsweredQs = (attempt.answeredQuestions || 0) > 0;

      // If user completed this test and the incomplete draft has 0 answered questions, ignore it
      if (isCompletedTest && !hasAnsweredQs) {
        return false;
      }

      return matchSeries && isPausedOrInProgress;
    });

    for (const attempt of seriesIncomplete) {
      const matchedTest = filteredTests.find(
        (t) =>
          hasMatchingIdentifier(
            [t._id, t.id, t.publicId, t.public_id, t.public_id_uuid, t.uuid],
            [
              attempt.testId,
              attempt.test_id,
              attempt.testPublicId,
              attempt.test_public_id,
              attempt.testUuid,
              attempt.test_uuid,
            ],
          ) ||
          hasMatchingIdentifier(
            [t.slug],
            [attempt.testSlug, attempt.test_slug],
          ),
      );
      if (matchedTest) {
        return {
          ...attempt,
          testDetails: matchedTest,
          title: attempt.testTitle || matchedTest.title,
        };
      }
    }
    return null;
  }, [user, incompleteAttempts, series, filteredTests, attemptRows]);

  // Next test recommendation for THIS specific series and active category (only shown if NO paused test exists AND user HAS ATTEMPTED AT LEAST ONE TEST in this series)
  const categoryNextTest = useMemo(() => {
    if (categoryResumeTest) return null;
    if (!user || !series || filteredTests.length === 0) return null;

    const currentSeriesSlug = series.slug;

    // Filter attempts to find tests the user has actually attempted in this series
    const seriesAttemptRows = attemptRows.filter(
      (a) =>
        hasMatchingIdentifier(
          [a.seriesId, a.series_id, a.seriesPublicId, a.series_public_id],
          [
            series._id,
            series.id,
            series.dbId,
            series.publicId,
            series.public_id,
          ],
        ) ||
        hasMatchingIdentifier(
          [a.seriesSlug, a.series_slug],
          [currentSeriesSlug],
        ),
    );

    // REAL RECOMMENDATION: Only show "Next Recommended Test" if user HAS ATTEMPTED at least one test in this series
    if (seriesAttemptRows.length === 0) return null;

    const attemptedTestIds = new Set(
      seriesAttemptRows.flatMap((a) =>
        identifierKeys(
          a.testId,
          a.test_id,
          a.testPublicId,
          a.test_public_id,
          a.testUuid,
          a.test_uuid,
        ),
      ),
    );
    const attemptedTestSlugs = new Set(
      seriesAttemptRows.flatMap((a) => identifierKeys(a.testSlug, a.test_slug)),
    );

    const isAvailable = (t) =>
      t.status !== "archived" &&
      !t.isComingSoon &&
      t.isActive !== false &&
      // Expired live tests/quizzes (end date in the past) are joinable no
      // more — never recommend them.
      !checkIsLiveExpired(t);

    const next = [...filteredTests]
      .filter(isAvailable)
      .sort((a, b) => {
        const orderDiff = (a.order || 0) - (b.order || 0);
        if (orderDiff !== 0) return orderDiff;
        return String(a.title || a.slug || a.id || "").localeCompare(
          String(b.title || b.slug || b.id || ""),
        );
      })
      .find((t) => {
        const testIds = identifierKeys(
          t.id,
          t._id,
          t.publicId,
          t.public_id,
          t.uuid,
        );
        const testSlug = identifierKeys(t.slug);
        return (
          !testIds.some((id) => attemptedTestIds.has(id)) &&
          !testSlug.some((slug) => attemptedTestSlugs.has(slug))
        );
      });

    if (next) {
      return {
        test: next,
        series,
        isQuiz: checkIsQuiz(next),
        isLive: checkIsLive(next),
      };
    }
    return null;
  }, [user, attemptRows, series, filteredTests, categoryResumeTest]);

  // Selecting a tab truncates the path at that level, so choosing a new
  // parent resets every deeper selection (the old per-level handlers did the
  // same thing with four fixed state variables).
  const handleCategoryPathChange = (depth, key) => {
    setSelectedPypYear("all");
    setCategoryPath([...categoryPath.slice(0, depth), key]);
    setAnimateKey((prev) => prev + 1);
  };

  // Use computed categories for navigation
  const _categoriesData = computedCategories;

  // Keep the selected path valid as the tree is rebuilt (tests list changes,
  // a category is deactivated, etc.) and publish the header counts.
  useEffect(() => {
    // Header "Types" chips are read straight off the same tree the tabs and the
    // filtered list use. The previous implementation re-derived exclusive
    // per-root counts with its own name/slug fallback, so the chips could
    // disagree with both the tab labels and the rows underneath them.
    const counts = Object.values(computedCategories)
      .map((node) => ({
        name: node.label,
        count: node.count || 0,
        displayOrder: node.displayOrder ?? 0,
      }))
      .filter((cat) => cat.count > 0)
      .sort((a, b) => a.displayOrder - b.displayOrder);
    setCategoryCounts(counts);
  }, [computedCategories]);

  // Only the series, its tests and their category tree are required for the
  // main catalog. Sidebar requests can finish separately.
  useEffect(() => {
    if (authResolved === false && authLoading) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted;
    setLoading(true);
    setCatalogLoadError(false);
    setSuggestedSeries([]);
    setRankings([]);
    setRankingsLoading(true);
    setUserStats(null);

    const loadOptional = (request, apply, description) =>
      request
        .then((data) => {
          if (current()) apply(data);
        })
        .catch((error) => {
          if (current()) logger.error(`Failed to fetch ${description}:`, error);
        });

    void loadOptional(getExamCategories(), setCategories, "exam categories");
    void loadOptional(getExams(), setExams, "exams");
    void loadOptional(
      api.get("/api/stages", { signal: controller.signal }),
      (response) => {
        const stages = response?.data?.data;
        if (Array.isArray(stages)) setAllStages(stages);
      },
      "stages",
    );
    if (user) {
      void loadOptional(
        getUserAnalytics({ userId: user.id }),
        (analytics) => {
          if (analytics && Object.keys(analytics).length) {
            setUserStats(analytics.summary || analytics);
          }
        },
        "user analytics",
      );
    }

    const categoriesReady = getTestCategories().then(
      (data) => ({ data }),
      (error) => ({ error }),
    );
    const loadRankings = (seriesId) => {
      if (!seriesId) {
        setRankingsLoading(false);
        return;
      }
      void loadOptional(
        getTopPerformers(5, seriesId),
        (response) => {
          const rows = response.data?.data || response.data || response || [];
          setRankings(Array.isArray(rows) ? rows : []);
        },
        "rankings",
      ).finally(() => {
        if (current()) setRankingsLoading(false);
      });
    };

    const fetchData = async () => {
      try {
        let seriesData = null;
        let lookupId = seriesId;
        let allSeries = [];
        let prefetchedRelated = null;

        if (isMyView || !lookupId || lookupId === "my") {
          // Resolve series for 'my' route or examSlug
          allSeries = await getTestSeries();
          let matched = null;
          // 1. A concrete series id/slug in the URL always wins.
          // /test-series/30/my must resolve to series 30 — never to the first
          // enrolled series (often CGL when several series share one exam
          // category slug like "ssc").
          if (lookupId && lookupId !== "my") {
            const idLower = String(lookupId).toLowerCase();
            matched =
              allSeries.find((s) =>
                [s.slug, s._id, s.id, s.public_id, s.publicId, s.dbId].some(
                  (v) =>
                    v !== undefined &&
                    v !== null &&
                    String(v).toLowerCase() === idLower,
                ),
              ) || null;
          }
          if (!matched && examSlug) {
            const slugLower = String(examSlug).toLowerCase();
            matched = allSeries.find(
              (s) =>
                (String(s.slug || "").toLowerCase() === slugLower ||
                  String(s.examId || s.exam_id || "").toLowerCase() ===
                    slugLower ||
                  String(s.category || "").toLowerCase() === slugLower) &&
                isSeriesEnrolled(user, s, [s._id, s.id]),
            );
            if (!matched) {
              matched = allSeries.find(
                (s) =>
                  String(s.slug || "").toLowerCase() === slugLower ||
                  String(s.examId || s.exam_id || "").toLowerCase() ===
                    slugLower ||
                  String(s.category || "").toLowerCase() === slugLower,
              );
            }
          }
          // Enrolled fallback applies only when there is no exam scope: on an
          // exam-scoped /my URL a non-matching fallback would silently render
          // the wrong exam's series (usually CGL). Leaving matched as null
          // shows the empty/not-enrolled state instead.
          if (!matched && user && !examSlug) {
            matched = allSeries.find((s) =>
              isSeriesEnrolled(user, s, [s._id, s.id]),
            );
          }
          // Do NOT fall back to allSeries[0] here — the first series in the
          // list is often CGL, so a non-matching examSlug would silently render
          // the CGL series instead of the requested Selection Phase series.
          // Leaving matched as null shows an empty/not-found state instead of
          // the wrong exam.
          seriesData = matched;
          lookupId = matched
            ? matched.slug || matched._id || matched.id
            : lookupId;
        } else {
          prefetchedRelated = getTestSeries().then(
            (data) => ({ data }),
            (error) => ({ error }),
          );
          seriesData = await getTestSeriesById(lookupId);
        }

        if (!current()) return;
        setSeries(seriesData);
        if (!seriesData) {
          setTests([]);
          setRankingsLoading(false);
          return;
        }

        const sid = seriesData._id || seriesData.id || lookupId;
        loadRankings(sid);

        const catalog = Promise.all([getTestsBySeriesId(sid), categoriesReady]);
        const relatedRequest = allSeries.length
          ? Promise.resolve(allSeries)
          : prefetchedRelated
            ? prefetchedRelated.then((res) => {
                if (res.error) throw res.error;
                return res.data;
              })
            : getTestSeries();
        void loadOptional(
          relatedRequest,
          (relatedSeries) => {
            // Fetch suggested series (sorted by admin order, respecting pinning)
            const targetSid = seriesData?._id || seriesData?.id || lookupId;
            const related = relatedSeries
              .filter(
                (s) =>
                  s._id !== targetSid &&
                  s.id !== targetSid &&
                  s.slug !== targetSid,
              )
              .filter(
                (s) =>
                  seriesData?.category && s.category === seriesData.category,
              )
              .sort((a, b) => {
                // Pinned items always first
                if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                // Sort by admin order
                return (a.order || 0) - (b.order || 0);
              })
              .slice(0, 5);

            if (related.length < 5) {
              const popular = relatedSeries
                .filter(
                  (s) =>
                    s._id !== targetSid &&
                    s.id !== targetSid &&
                    s.slug !== targetSid &&
                    !related.find((r) => r._id === s._id),
                )
                .sort((a, b) => {
                  // Pinned items always first
                  if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
                  // Sort by admin order first
                  const orderDiff = (a.order || 0) - (b.order || 0);
                  if (orderDiff !== 0) return orderDiff;
                  // If same order, sort by popularity
                  return (
                    (b.usersCount ?? b.enrollmentCount ?? 0) -
                    (a.usersCount ?? a.enrollmentCount ?? 0)
                  );
                })
                .slice(0, 5 - related.length);
              related.push(...popular);
            }

            setSuggestedSeries(related);
          },
          "suggested series",
        );

        const [testsData, categoryResult] = await catalog;
        if (!current()) return;
        if (categoryResult.error) throw categoryResult.error;
        setAllTestCategories(categoryResult.data ?? []);

        const uniqueTests = [];
        const seenIds = new Set();
        for (const test of Array.isArray(testsData) ? testsData : []) {
          const id = String(
            test.id ?? test._id ?? test.public_id ?? test.slug ?? "",
          );
          if (id && !seenIds.has(id)) {
            seenIds.add(id);
            uniqueTests.push(test);
          }
        }
        setTests(uniqueTests);
      } catch (error) {
        if (!current()) return;
        logger.error("Failed to fetch series catalog:", error);
        setCatalogLoadError(true);
      } finally {
        if (current()) setLoading(false);
      }
    };

    void fetchData();
    return () => controller.abort();
  }, [
    seriesId,
    examSlug,
    location.pathname,
    user?.id,
    loadRevision,
    authResolved,
    authLoading,
  ]);

  // Normalize canonical /test-series/:id URLs to the pretty exam-scoped form
  // /:examSlug/test-series/:seriesSlug when the viewer is enrolled.
  // Never normalize to /:examSlug/test-series/my: exam-category slugs are
  // shared by several series ("ssc" covers both CGL and Selection Post), so a
  // /my URL can resolve to the wrong series. Series-specific URLs are
  // unambiguous. /my URLs are left alone.
  useEffect(() => {
    if (!series || loading || catalogLoadError) return;
    if (location.pathname.endsWith("/my")) return;
    const enrolledSeries = user?.enrolledSeries || [];
    const isEnrolled = isSeriesEnrolled(enrolledSeries, series);
    if (user && isEnrolled) {
      const rawExamSlug =
        examSlug ||
        series.examSlug ||
        series.exam_slug ||
        series.examCategory ||
        series.exam_category ||
        series.category ||
        null;
      // Never fabricate an exam slug — without one, stay on the canonical URL.
      if (!rawExamSlug || !String(rawExamSlug).trim()) return;
      const catSlug = String(rawExamSlug).toLowerCase().replace(/\s+/g, "-");
      const seriesSlug = series.slug || series._id || series.id;
      const expectedPath = `/${catSlug}/test-series/${seriesSlug}`;
      if (location.pathname !== expectedPath) {
        navigate(expectedPath, { replace: true });
      }
    }
  }, [series, user, location.pathname, navigate, loading, catalogLoadError]);

  // Get dynamic labels for category and exam
  const _categoryLabel = useMemo(() => {
    if (!series || !categories.length) return series?.category || "Test Series";
    const cat = categories.find(
      (c) =>
        c.category_id === series.category ||
        c.slug === series.category ||
        String(c.id) === String(series.category),
    );
    return cat?.label || series.category;
  }, [series, categories]);

  // Pagination limit of 5 tests per page
  const TESTS_PER_PAGE = 5;
  const totalTestPages = Math.ceil(filteredTests.length / TESTS_PER_PAGE);

  const paginatedTests = useMemo(() => {
    const safePage = Math.max(1, Math.min(currentPage, totalTestPages || 1));
    const start = (safePage - 1) * TESTS_PER_PAGE;
    return filteredTests.slice(start, start + TESTS_PER_PAGE);
  }, [filteredTests, currentPage, totalTestPages]);

  // Reset to page 1 whenever filters or the series itself change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    categoryPath,
    activeStage,
    activePypYear,
    seriesId,
    series?.id,
    series?._id,
  ]);

  const hasProPass = user?.hasProPass || false;
  const isAdmin = user?.role === "admin";

  // Loading state — mirror full-width hero, category tabs + test cards, and sidebar
  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading Test Series"
        className="relative min-h-screen bg-[#F5F7FB] dark:bg-slate-950 overflow-hidden"
      >
        <Helmet>
          <title>
            {series?.title
              ? `${series.title} | Trstprep`
              : "Test Series | Trstprep"}
          </title>
          <meta
            name="description"
            content="View test details, enroll, and start practicing on Trstprep."
          />
        </Helmet>
        <span className="sr-only">Loading Test Series...</span>

        {/* Subtle Small Dot-Matrix Background */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(rgba(100,116,139,0.22)_1px,transparent_1px)] dark:bg-[radial-gradient(rgba(148,163,184,0.14)_1px,transparent_1px)] [background-size:18px_18px]"
        />

        <div className="relative z-10 mx-auto px-2 sm:px-4 lg:px-4 pt-3 sm:pt-4 md:pt-5 pb-6">
          {/* Hero Skeleton */}
          <div className="bg-white/90 dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 p-4 sm:p-6 md:p-8 mb-6 shadow-sm">
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 md:gap-6">
              <div className="flex-1 min-w-0 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="h-5 w-20 rounded-full skeleton-enhanced" />
                  <div className="h-5 w-24 rounded-full skeleton-enhanced" />
                </div>
                <div className="h-7 sm:h-8 w-3/4 max-w-lg rounded-lg skeleton-enhanced" />
                <div className="h-4 w-full max-w-xl rounded skeleton-enhanced" />
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <div className="h-7 w-24 rounded-lg skeleton-enhanced" />
                  <div className="h-7 w-24 rounded-lg skeleton-enhanced" />
                  <div className="h-7 w-28 rounded-lg skeleton-enhanced" />
                </div>
              </div>
              <div className="w-full md:w-56 shrink-0 space-y-2.5">
                <div className="h-10 w-full rounded-xl skeleton-enhanced" />
                <div className="h-14 w-full rounded-2xl skeleton-enhanced hidden md:block" />
              </div>
            </div>
          </div>

          {/* Main Content + Right Sidebar Skeleton */}
          <div className="flex flex-col lg:flex-row gap-6">
            {/* Tests Column Skeleton */}
            <div className="flex-1 min-w-0 space-y-5">
              {/* Recommendations Row Skeleton */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {[1, 2].map((i, idx) => (
                  <div
                    key={i}
                    style={{ "--card-index": idx }}
                    className="card-enter bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-4 space-y-3 shadow-sm"
                  >
                    <div className="flex justify-between items-center">
                      <div className="h-5 w-20 rounded-md skeleton-enhanced" />
                      <div className="h-4 w-14 rounded skeleton-enhanced" />
                    </div>
                    <div className="h-5 w-4/5 rounded skeleton-enhanced" />
                    <div className="flex gap-3">
                      <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                      <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                      <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                    </div>
                    <div className="h-9 w-full rounded-xl skeleton-enhanced" />
                  </div>
                ))}
              </div>

              {/* Tabs & Test List Container Skeleton */}
              <div className="bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="p-2.5 bg-slate-50/80 dark:bg-slate-900/60 border-b border-slate-200/70 dark:border-slate-800 flex gap-2 overflow-hidden">
                  {[1, 2, 3, 4].map((tab) => (
                    <div
                      key={tab}
                      className="h-9 flex-1 min-w-[90px] rounded-xl skeleton-enhanced"
                    />
                  ))}
                </div>
                <div className="p-3 sm:p-4 border-b border-slate-100 dark:border-slate-800 flex gap-2 overflow-hidden">
                  {[1, 2, 3].map((pill) => (
                    <div
                      key={pill}
                      className="h-7 w-24 rounded-xl skeleton-enhanced shrink-0"
                    />
                  ))}
                </div>
                <div className="p-3.5 sm:p-5 space-y-3">
                  {[1, 2, 3, 4].map((row, idx) => (
                    <div
                      key={row}
                      style={{ "--card-index": idx }}
                      className="card-enter bg-slate-50/70 dark:bg-slate-800/40 rounded-xl border border-slate-200/75 dark:border-slate-700/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex items-center gap-2">
                          <div className="h-4 w-14 rounded-md skeleton-enhanced" />
                          <div className="h-4 w-16 rounded-md skeleton-enhanced" />
                        </div>
                        <div className="h-5 w-3/4 max-w-md rounded skeleton-enhanced" />
                        <div className="flex gap-3">
                          <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                          <div className="h-3.5 w-16 rounded skeleton-enhanced" />
                          <div className="h-3.5 w-20 rounded skeleton-enhanced" />
                        </div>
                      </div>
                      <div className="h-9 w-full sm:w-28 rounded-xl skeleton-enhanced shrink-0" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Sidebar Skeleton (Desktop) */}
            <div className="hidden lg:block w-80 flex-shrink-0 space-y-6">
              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm overflow-hidden">
                <div className="p-4 border-b border-slate-100 dark:border-slate-800 space-y-2">
                  <div className="h-5 w-36 rounded skeleton-enhanced" />
                  <div className="h-3 w-28 rounded skeleton-enhanced" />
                </div>
                <div className="p-4 space-y-3">
                  {[1, 2, 3].map((item, idx) => (
                    <div
                      key={item}
                      style={{ "--card-index": idx }}
                      className="card-enter flex items-center gap-3 p-2 rounded-xl bg-slate-50/70 dark:bg-slate-800/40"
                    >
                      <div className="w-7 h-7 rounded-md skeleton-enhanced shrink-0" />
                      <div className="w-8 h-8 rounded-full skeleton-enhanced shrink-0" />
                      <div className="flex-1 space-y-1.5">
                        <div className="h-3.5 w-24 rounded skeleton-enhanced" />
                        <div className="h-2.5 w-14 rounded skeleton-enhanced" />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/80 dark:border-slate-800 shadow-sm p-4 space-y-3">
                <div className="h-5 w-40 rounded skeleton-enhanced" />
                <div className="h-16 w-full rounded-xl skeleton-enhanced" />
                <div className="h-16 w-full rounded-xl skeleton-enhanced" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (catalogLoadError) {
    return (
      <div className="min-h-screen flex items-center justify-center px-4">
        <div className="text-center" role="alert">
          <h1 className="text-2xl font-bold mb-3">
            Couldn’t load this test series
          </h1>
          <p className="mb-4">The catalog didn’t load. Try again.</p>
          <button
            type="button"
            className="rounded-lg bg-indigo-600 px-4 py-2 font-semibold text-white"
            onClick={() => setLoadRevision((revision) => revision + 1)}
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Show 404 Not Found if series doesn't exist
  if (!series) {
    return (
      <div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center px-4">
        <Helmet>
          <title>Test Series Not Found | Trstprep</title>
          <meta
            name="description"
            content="The requested test series was not found."
          />
        </Helmet>
        <div className="text-center">
          <div className="text-6xl mb-4">📦</div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
            Test Series Not Found
          </h1>
          <p className="text-gray-600 dark:text-gray-300 mb-2">
            The test series you're looking for doesn't exist in our system.
          </p>
          <p className="text-gray-500 dark:text-gray-400 mb-6">
            Please check the URL or browse our available test series.
          </p>
          <Link
            to="/test-series"
            className="inline-flex items-center gap-2 px-6 py-3 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition"
          >
            Browse All Series
          </Link>
        </div>
      </div>
    );
  }

  // Temporary event inventory must not prevent an empty permanent series
  // from displaying its existing preparation/empty state.
  const showComingSoonBanner =
    series &&
    (series.isComingSoon ||
      (visibleTests.length === 0 && totalPermanentTests === 0));

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900">
      {ConfirmDialog}
      <Helmet>
        <title>{series?.title || "Test Details"} | Trstprep</title>
        <meta
          name="description"
          content={
            series?.description ||
            "View test details, enroll, and start practicing on Trstprep."
          }
        />
        <meta
          property="og:title"
          content={`${series?.title || "Test Details"} | Trstprep`}
        />
        <meta
          property="og:description"
          content={
            series?.description ||
            "View test details, enroll, and start practicing on Trstprep."
          }
        />
        <meta property="og:type" content="website" />
        <meta property="og:image" content="/og-image.png" />
      </Helmet>
      <div className="mx-auto px-2 sm:px-4 lg:px-4 pt-3 sm:pt-4 md:pt-5 pb-6">
        {/* Coming Soon Banner */}
        {showComingSoonBanner && (
          <div className="bg-gradient-to-r from-amber-50 to-orange-50 dark:from-amber-900/20 dark:to-orange-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 mb-4">
            <div className="flex items-center gap-3">
              <div className="flex-shrink-0">
                <Clock className="w-6 h-6 text-amber-600 dark:text-amber-400" />
              </div>
              <div className="flex-1">
                <h2 className="text-sm font-semibold text-amber-800 dark:text-amber-200 mb-1">
                  {series.isComingSoon
                    ? "Coming Soon - Tests Under Preparation"
                    : "No permanent tests published yet"}
                </h2>
                <p className="text-sm text-amber-700 dark:text-amber-300">
                  {series.isComingSoon
                    ? "This test series is being prepared."
                    : "This series currently has no published permanent tests."}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => navigate(-1)}
                  className="px-3 py-1.5 bg-white/50 dark:bg-gray-800/50 hover:bg-white dark:hover:bg-gray-700 text-amber-800 dark:text-amber-200 text-xs font-semibold rounded-lg transition-all border border-amber-200 dark:border-amber-800"
                >
                  Go Back
                </button>
                <button
                  onClick={() => {
                    toast("You will be notified when tests are available!");
                  }}
                  className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg transition-all shadow-sm"
                >
                  Notify Me
                </button>
              </div>
            </div>
          </div>
        )}

        {/* FULL WIDTH HERO SECTION */}
        <div className="relative bg-gradient-to-br from-indigo-50 via-slate-50 to-indigo-100 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-950 rounded-2xl sm:rounded-3xl border border-indigo-100 dark:border-indigo-950/40 p-4 sm:p-6 md:p-8 mb-6 shadow-card dark:shadow-2xl transition-all duration-300">
          {/* Animated Glow Background Effects */}
          <div className="absolute inset-0 overflow-hidden pointer-events-none z-0 rounded-2xl sm:rounded-3xl">
            <div className="absolute -top-40 -left-40 w-96 h-96 bg-indigo-400/10 dark:bg-indigo-500/15 rounded-full blur-3xl animate-pulse duration-[8000ms]" />
            <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-violet-400/10 dark:bg-indigo-600/15 rounded-full blur-3xl animate-pulse duration-[6000ms]" />
            <div className="absolute inset-0 opacity-[0.06] dark:opacity-5 bg-[linear-gradient(to_right,#80808012_1px,transparent_1px),linear-gradient(to_bottom,#80808012_1px,transparent_1px)] bg-[size:20px_20px]" />
          </div>

          <div className="flex flex-col md:flex-row md:items-stretch md:justify-between gap-2 md:gap-6 relative z-10">
            {/* Left - Info */}
            <div className="flex-1">
              {/* First Row: Name & Options */}
              <div className="flex justify-between items-start gap-3 sm:gap-4 mb-3">
                <div className="flex-1 min-w-0">
                  <h1 className="text-xl sm:text-2xl lg:text-3xl font-black text-slate-900 dark:text-white tracking-tight leading-snug">
                    <span className="align-middle">{series.title}</span>
                    {hasProPass && (
                      <span
                        title="Pro Pass is active on your account"
                        className="inline-flex items-center gap-1 ml-2 align-middle bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 px-2 sm:px-2.5 py-0.5 rounded-full text-[10px] sm:text-xs font-bold shadow-2xs whitespace-nowrap -translate-y-0.5"
                      >
                        <Crown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                        Pro Pass Active
                      </span>
                    )}
                  </h1>
                </div>

                {/* Triple Dot / Unenroll Options (Mobile Only) */}
                {isEnrolled && (
                  <div className="relative flex-shrink-0 md:hidden z-20">
                    <button
                      onClick={() => setShowDropdownMenu(!showDropdownMenu)}
                      className="p-1.5 bg-white/80 hover:bg-white text-slate-600 border border-slate-200 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white dark:border-white/10 rounded-xl transition-all shadow-sm cursor-pointer"
                      title="More options"
                      aria-label="More options"
                    >
                      <MoreVertical className="w-5 h-5" />
                    </button>

                    {showDropdownMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-40"
                          onClick={() => setShowDropdownMenu(false)}
                        />
                        <div className="absolute right-0 mt-2 min-w-[140px] w-auto bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-2xl shadow-xl z-50 py-1.5 flex flex-col transform origin-top-right whitespace-nowrap">
                          <button
                            onClick={() => {
                              handleUnenroll();
                              setShowDropdownMenu(false);
                            }}
                            className="px-4 py-2 text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 w-full text-left transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="w-4 h-4 shrink-0" />
                            <span>Unenroll</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Second Row: Stats Bar in One Row on Mobile with Subtle Back Effect */}
              <div
                role="group"
                aria-label="Published series counts"
                className="inline-flex sm:flex items-center gap-3 sm:gap-4 max-w-full overflow-x-auto no-scrollbar py-1.5 px-3 mb-3 bg-white/60 dark:bg-white/[0.04] backdrop-blur-xs border border-indigo-100/80 dark:border-white/10 rounded-xl sm:rounded-2xl shadow-2xs text-xs sm:text-sm text-slate-600 dark:text-indigo-200/80 whitespace-nowrap"
              >
                <div className="flex items-center gap-1.5 shrink-0">
                  <FileText className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-500 dark:text-indigo-400" />
                  <span className="font-bold text-slate-900 dark:text-white">
                    {totalPermanentTests}
                  </span>{" "}
                  <span>Tests</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Users className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-indigo-500 dark:text-indigo-400" />
                  <span className="font-bold text-slate-900 dark:text-white">
                    {series.usersCount ??
                      series.enrollmentCount ??
                      series.users_count ??
                      (typeof series.users === "number"
                        ? series.users
                        : series.users || 0)}
                  </span>{" "}
                  <span>Users</span>
                </div>
                {Boolean(series.rating) && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Star className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-amber-400 fill-amber-400" />
                    <span className="font-bold text-slate-900 dark:text-white">
                      {series.rating}
                    </span>
                  </div>
                )}
                <span className="bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-500/30 px-2 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-semibold shrink-0">
                  {permanentFreeTestsCount} Free Tests
                </span>
              </div>

              {/* Description & Covers Tier */}
              {(series.description || seriesStages.length > 0) && (
                <div className="mb-3 text-xs sm:text-sm text-slate-600 dark:text-indigo-200/80">
                  {series.description && (
                    <div className="flex items-start gap-1.5">
                      <p
                        className={`text-slate-700 dark:text-indigo-100/90 leading-relaxed font-medium ${
                          isDescriptionExpanded
                            ? ""
                            : "line-clamp-1 md:line-clamp-none"
                        }`}
                      >
                        {series.description}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          setIsDescriptionExpanded(!isDescriptionExpanded)
                        }
                        className="md:hidden text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline shrink-0 ml-1 cursor-pointer select-none"
                      >
                        {isDescriptionExpanded ? "Less" : "More"}
                      </button>
                    </div>
                  )}

                  {/* Covers Stage Badges */}
                  {seriesStages.length > 0 && (
                    <div
                      className={`flex flex-wrap items-center gap-1.5 ${
                        series.description ? "mt-2" : ""
                      } ${!isDescriptionExpanded && series.description ? "hidden md:flex" : "flex"}`}
                    >
                      <span className="text-[10px] sm:text-xs font-bold text-slate-550 dark:text-indigo-200/60 whitespace-nowrap">
                        Covers:
                      </span>
                      {seriesStages.map((stage) => (
                        <span
                          key={stage._id || stage.id}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-indigo-50/70 text-indigo-700 border border-indigo-100 dark:bg-white/5 dark:text-indigo-200 dark:border-white/10 text-[10px] sm:text-xs font-semibold rounded-full"
                        >
                          {stage.icon && <span>{stage.icon}</span>}
                          {stage.name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* After Description: Test Types (Left) and Stage Selection Dropdown (Right) */}
              <div className="flex items-center justify-between gap-2.5 sm:gap-4 pt-2.5 border-t border-slate-200/60 dark:border-white/10">
                {/* Left Side: Test Types - Distinct text and number styling */}
                {categoryCounts.length > 0 ? (
                  <div className="flex items-center gap-2 flex-nowrap overflow-x-auto no-scrollbar py-0.5">
                    {categoryCounts.map((cat, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 px-2.5 py-1 bg-white dark:bg-slate-800/80 border border-slate-200/90 dark:border-white/10 rounded-xl shrink-0 whitespace-nowrap shadow-2xs"
                      >
                        <span className="text-xs font-bold text-slate-700 dark:text-indigo-100">
                          {cat.name}
                        </span>
                        <span className="inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded-md text-xs font-black bg-indigo-50 text-indigo-700 border border-indigo-100 dark:bg-white/10 dark:text-white dark:border-white/10">
                          {cat.count}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div />
                )}

                {/* Right Side: Stage Dropdown (Unified) */}
                <div className="flex-shrink-0 relative">
                  <div className="relative">
                    <select
                      aria-label="Active stage"
                      value={activeStage}
                      onChange={(e) => setActiveStage(e.target.value)}
                      className="appearance-none bg-white border border-slate-200 text-slate-700 dark:bg-white/10 dark:border-white/10 dark:text-white rounded-xl pl-3 pr-8 py-1.5 text-xs sm:text-sm font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent cursor-pointer shadow-2xs transition-all hover:border-indigo-300 dark:hover:border-indigo-600"
                    >
                      {stageOptions.map((option) => (
                        <option
                          key={option.key}
                          value={option.key}
                          className="bg-white text-gray-900 dark:bg-slate-900 dark:text-white"
                        >
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 dark:text-indigo-300 pointer-events-none" />
                  </div>
                </div>
              </div>
            </div>

            {/* Right - Stage Menu & CTA */}
            <div className="flex flex-col justify-center relative md:w-auto md:items-end md:min-w-[190px]">
              {/* Desktop Triple Dot / Unenroll Options */}
              {isEnrolled && (
                <div className="hidden md:block absolute top-0 right-0 z-20">
                  <button
                    onClick={() => setShowDropdownMenu(!showDropdownMenu)}
                    className="p-2 bg-white/80 hover:bg-white text-slate-600 border border-slate-200 dark:bg-white/10 dark:hover:bg-white/20 dark:text-white dark:border-white/10 rounded-xl transition-all shadow-sm cursor-pointer"
                    title="More options"
                    aria-label="More options"
                  >
                    <MoreVertical className="w-5 h-5" />
                  </button>

                  {showDropdownMenu && (
                    <>
                      <div
                        className="fixed inset-0 z-40"
                        onClick={() => setShowDropdownMenu(false)}
                      />
                      <div className="absolute right-0 mt-2 min-w-[140px] w-auto bg-white dark:bg-gray-800 border border-gray-100 dark:border-gray-700 rounded-2xl shadow-xl z-50 py-1.5 flex flex-col transform origin-top-right whitespace-nowrap">
                        <button
                          onClick={() => {
                            handleUnenroll();
                            setShowDropdownMenu(false);
                          }}
                          className="px-4 py-2 text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 flex items-center gap-2 w-full text-left transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" />
                          <span>Unenroll</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Action Buttons Section */}
              <div className="flex flex-col gap-2.5 w-full md:w-auto items-stretch md:items-end">
                {showComingSoonBanner && stageEvents.length === 0 ? (
                  <button
                    disabled
                    className="px-4 py-2 bg-gray-400 dark:bg-gray-600 text-white font-semibold md:font-bold rounded-lg cursor-not-allowed flex items-center justify-center gap-1.5 md:gap-2 text-xs md:text-sm h-[38px]"
                  >
                    Coming Soon
                  </button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 justify-end">
                    {/* Free Series: Add button for unenrolled users */}
                    {!isSeriesPro && !isEnrolled && (
                      <button
                        onClick={handleEnroll}
                        disabled={isEnrolling}
                        className="px-3 md:px-4 py-2 bg-gradient-to-r from-brand-start to-brand-end text-white font-semibold md:font-bold rounded-lg hover:shadow-lg transition-all flex items-center justify-center gap-1.5 md:gap-2 text-xs md:text-sm h-[36px] md:h-[38px] disabled:opacity-50 cursor-pointer shadow-sm"
                      >
                        {isEnrolling ? (
                          "Adding..."
                        ) : (
                          <>
                            Add
                            <ArrowRight className="w-3.5 h-3.5 md:w-4 md:h-4" />
                          </>
                        )}
                      </button>
                    )}

                    {/* Pro Series: Add button ONLY for already-Pro / Admin users who are not yet enrolled */}
                    {isSeriesPro && (isUserPro || isAdmin) && !isEnrolled && (
                      <button
                        onClick={handleEnroll}
                        disabled={isEnrolling}
                        className="px-3 md:px-4 py-2 bg-gradient-to-r from-brand-start to-brand-end text-white font-semibold md:font-bold rounded-lg hover:shadow-lg transition-all flex items-center justify-center gap-1.5 md:gap-2 text-xs md:text-sm h-[36px] md:h-[38px] disabled:opacity-50 cursor-pointer shadow-sm"
                      >
                        {isEnrolling ? (
                          "Adding..."
                        ) : (
                          <>
                            Add
                            <ArrowRight className="w-3.5 h-3.5 md:w-4 md:h-4" />
                          </>
                        )}
                      </button>
                    )}

                    {/* Get Pro Pass Button (shown for free / non-pro users) */}
                    {!isUserPro && !isAdmin && (
                      <Link
                        to="/pass"
                        className="px-3 md:px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-600 hover:to-orange-600 text-white font-semibold md:font-bold rounded-lg hover:shadow-lg transition-all flex items-center justify-center gap-1.5 md:gap-2 text-xs md:text-sm h-[36px] md:h-[38px] shadow-sm cursor-pointer whitespace-nowrap"
                      >
                        <Crown className="w-3.5 h-3.5 md:w-4 md:h-4" />
                        Get Pro Pass
                      </Link>
                    )}
                  </div>
                )}

                {/* Progress Card (if enrolled on desktop) */}
                {isEnrolled && !isAdmin && (
                  <div className="hidden md:block w-full min-w-[200px] mt-1">
                    <div className="bg-slate-100/50 border border-slate-150 dark:bg-white/5 dark:border-white/10 rounded-2xl p-3">
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-xs font-semibold text-slate-600 dark:text-indigo-200 flex items-center gap-1.5">
                          {progressPercentage >= 100 ? (
                            <Trophy
                              className="w-3.5 h-3.5 text-amber-500"
                              aria-label="Series completed"
                            />
                          ) : progressPercentage >= 50 ? (
                            <Medal
                              className="w-3.5 h-3.5 text-indigo-500"
                              aria-label="Halfway there"
                            />
                          ) : (
                            <Flame
                              className="w-3.5 h-3.5 text-orange-500"
                              aria-label="Keep going"
                            />
                          )}
                          Your Progress
                        </span>
                        <span className="text-xs font-black text-slate-950 dark:text-indigo-300">
                          {progressPercentage}%
                        </span>
                      </div>
                      <div className="h-2 bg-slate-200 dark:bg-white/10 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-emerald-400 to-teal-500 rounded-full transition-all duration-500"
                          style={{ width: `${progressPercentage}%` }}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Main Layout: Tests + Sidebar */}
        <div className="flex flex-col lg:flex-row gap-6">
          {/* Tests List */}
          <div className="flex-1 min-w-0">
            {/* LOGGED-IN USER: Resume + Next Test recommendations for this series and active category */}
            {user && (categoryResumeTest || categoryNextTest) && (
              <section className="fade-in mb-6">
                <div className="flex items-center gap-2 mb-2.5">
                  <span className="text-xl">🚀</span>
                  <h2 className="text-base sm:text-lg font-bold text-gray-900 dark:text-white">
                    Up Next
                  </h2>
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold tracking-wide bg-gradient-to-r from-indigo-500 to-purple-600 text-white shadow-2xs">
                    {categoryResumeTest
                      ? "RESUME RECOMMENDED"
                      : "NEXT RECOMMENDED TEST"}
                  </span>
                </div>
                <div>
                  {/* Resume paused / in-progress test */}
                  {categoryResumeTest && (
                    <div className="bg-white dark:bg-gray-800 rounded-2xl transition-all duration-200 overflow-hidden shadow-xs border-2 border-amber-300 dark:border-amber-700 hover:border-amber-400 hover:shadow-md">
                      {/* Main Content */}
                      <div className="px-3.5 py-2.5">
                        {/* Title + CTA Row */}
                        <div className="flex justify-between items-start gap-2.5">
                          <h3 className="text-sm md:text-base font-bold text-gray-900 dark:text-white leading-snug line-clamp-2 flex-1">
                            {categoryResumeTest.title}
                          </h3>
                          <Link
                            to={(() => {
                              const resumeTestId =
                                categoryResumeTest.public_id_uuid ||
                                categoryResumeTest.public_id ||
                                categoryResumeTest.testDetails?.public_id ||
                                categoryResumeTest.testId ||
                                categoryResumeTest.testDetails?.id ||
                                categoryResumeTest.testDetails?._id ||
                                categoryResumeTest.slug;
                              const resumeSlug =
                                categoryResumeTest.seriesSlug || series?.slug;
                              const attemptNo =
                                categoryResumeTest.attemptNo ||
                                categoryResumeTest.attemptNumber ||
                                1;
                              return resumeSlug
                                ? `/${resumeSlug}/tests/${resumeTestId}?attemptNo=${attemptNo}`
                                : `/test/${seriesId || "all"}/${resumeTestId}?attemptNo=${attemptNo}`;
                            })()}
                            className="flex-shrink-0 px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-xs md:text-sm font-bold whitespace-nowrap transition-all duration-150 shadow-sm cursor-pointer"
                          >
                            Resume
                          </Link>
                        </div>

                        {/* Meta Info Row */}
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-gray-500 dark:text-gray-400">
                          <span className="flex items-center gap-1">
                            <span className="text-sm">❓</span>
                            {categoryResumeTest.answeredQuestions || 0}/
                            {categoryResumeTest.totalQuestions ||
                              categoryResumeTest.testDetails?.totalQuestions ||
                              0}{" "}
                            Qs Answered
                          </span>
                          <span className="text-gray-300 dark:text-gray-500">
                            |
                          </span>
                          <span className="flex items-center gap-1">
                            <span className="text-sm">📄</span>
                            {categoryResumeTest.testDetails?.totalMarks ||
                              categoryResumeTest.testDetails?.marks ||
                              200}{" "}
                            Marks
                          </span>
                          <span className="text-gray-300 dark:text-gray-500">
                            |
                          </span>
                          {categoryResumeTest.remainingTimeSeconds > 0 ? (
                            <span className="flex items-center gap-1">
                              <span className="text-sm">🕒</span>
                              {Math.round(
                                categoryResumeTest.remainingTimeSeconds / 60,
                              )}{" "}
                              Mins Left
                            </span>
                          ) : (
                            <span className="flex items-center gap-1">
                              <span className="text-sm">🕒</span>
                              {categoryResumeTest.testDetails?.duration ||
                                60}{" "}
                              Mins Total
                            </span>
                          )}
                        </div>

                        {/* Progress Bar */}
                        <div className="mt-3">
                          <div className="flex justify-between items-center text-[10px] text-gray-400 dark:text-gray-500 mb-1">
                            <span>Progress</span>
                            <span>{categoryResumeTest.progressPct || 0}%</span>
                          </div>
                          <div className="h-1.5 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-gradient-to-r from-amber-500 to-orange-500 rounded-full transition-all duration-300"
                              style={{
                                width: `${categoryResumeTest.progressPct || 0}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Footer */}
                      <div className="bg-gray-50/80 dark:bg-gray-800/80 border-t border-gray-100 dark:border-gray-700 px-3.5 py-2">
                        <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
                          <span className="flex items-center gap-1">
                            <span className="text-sm">🌐</span>
                            {categoryResumeTest.seriesTitle || series.title}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Next test in this series */}
                  {categoryNextTest && (
                    <TestCard
                      test={categoryNextTest.test}
                      seriesId={series.slug || series._id || seriesId}
                      series={series}
                      user={user}
                    />
                  )}
                </div>
              </section>
            )}

            {/* Combined Tabs and Tests Section with Background */}
            <div className="bg-white dark:bg-gray-800/95 rounded-2xl sm:rounded-3xl border border-gray-200/90 dark:border-gray-700/80 shadow-xs sm:shadow-sm overflow-hidden transition-all">
              {/* Main Category Tabs - Full Width Segmented Control */}
              <div className="w-full p-1.5 sm:p-2 bg-gray-50/70 dark:bg-gray-900/40 border-b border-gray-200/80 dark:border-gray-700/80">
                <div
                  className="w-full flex bg-gray-100/90 dark:bg-gray-700/80 p-1 sm:p-1.5 rounded-xl sm:rounded-2xl overflow-x-auto no-scrollbar border border-gray-200/50 dark:border-gray-600/50 shadow-2xs"
                  style={{ scrollbarWidth: "none", msOverflowStyle: "none" }}
                >
                  {Object.keys(computedCategories)
                    .sort((a, b) => {
                      const catA = allTestCategories.find(
                        (c) => c.slug === a || String(c._id || c.id) === a,
                      );
                      const catB = allTestCategories.find(
                        (c) => c.slug === b || String(c._id || c.id) === b,
                      );
                      return (
                        (catA?.displayOrder || 0) - (catB?.displayOrder || 0)
                      );
                    })
                    .map((catKey) => (
                      <button
                        key={catKey}
                        onClick={() => handleCategoryPathChange(0, catKey)}
                        aria-pressed={
                          !showingEvents && categoryPath[0] === catKey
                        }
                        className={`flex-1 min-w-max px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg sm:rounded-xl transition-all flex items-center justify-center gap-2 cursor-pointer shrink-0 sm:shrink ${
                          !showingEvents && categoryPath[0] === catKey
                            ? "bg-white dark:bg-gray-800 text-brand-start shadow-sm"
                            : "text-gray-500 dark:text-gray-400 hover:text-gray-700 hover:bg-gray-200/50 dark:hover:bg-gray-700/50"
                        }`}
                      >
                        <span className="text-xs font-bold whitespace-nowrap shrink-0">
                          {computedCategories[catKey].label}
                        </span>
                        <span
                          className={`inline-flex items-center justify-center shrink-0 min-w-[20px] text-xs font-black px-1.5 py-0.5 rounded-md sm:rounded-lg ${
                            !showingEvents && categoryPath[0] === catKey
                              ? "bg-brand-start/10 text-brand-start"
                              : "bg-gray-200/60 dark:bg-gray-600/60 text-gray-500 dark:text-gray-400"
                          }`}
                        >
                          {computedCategories[catKey].count || 0}
                        </span>
                      </button>
                    ))}
                  {stageEvents.length > 0 && (
                    <button
                      type="button"
                      aria-pressed={showingEvents}
                      onClick={() =>
                        handleCategoryPathChange(0, SCHEDULED_EVENT_TAB)
                      }
                      className={`flex-1 min-w-max px-3 sm:px-4 py-2 sm:py-2.5 rounded-lg sm:rounded-xl text-xs font-bold whitespace-nowrap ${showingEvents ? "bg-white dark:bg-gray-800 text-brand-start shadow-sm" : "text-gray-500 dark:text-gray-400 hover:bg-gray-200/50 dark:hover:bg-gray-700/50"}`}
                    >
                      {stageEvents.some(checkIsQuiz)
                        ? stageEvents.some((event) => !checkIsQuiz(event))
                          ? "Live Tests & Quizzes"
                          : "Scheduled Quizzes"
                        : "Live Tests"}
                      <span className="ml-2 text-xs">{stageEvents.length}</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Deeper category levels, rendered from the selected path. There is
                  no fixed number of layers: each row is the children of the
                  previous selection, bounded by MAX_CATEGORY_DEPTH. */}
              {!showingEvents &&
                categoryLevels.map((level) => (
                  <div
                    key={`category-level-${level.depth}`}
                    role="group"
                    aria-label={`${level.parent.label} subcategories`}
                    className={`flex gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar py-2.5 px-3 sm:px-4 border-b border-gray-100 dark:border-gray-700/60 ${
                      level.depth === 1
                        ? "bg-gray-50/40 dark:bg-gray-800/20"
                        : "bg-gray-50/20 dark:bg-gray-800/10"
                    }`}
                  >
                    {level.options.map((option) => {
                      const isActive = level.selected === option.key;
                      return (
                        <button
                          key={option.key}
                          type="button"
                          onClick={() =>
                            handleCategoryPathChange(level.depth, option.key)
                          }
                          aria-pressed={isActive}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap transition-all flex-shrink-0 cursor-pointer ${
                            isActive
                              ? level.depth === 1
                                ? "bg-brand-start text-white shadow-2xs"
                                : level.depth === 2
                                  ? "bg-indigo-600 text-white shadow-2xs"
                                  : "bg-gray-800 dark:bg-gray-200 text-white dark:text-gray-900 shadow-2xs"
                              : "bg-gray-100 dark:bg-gray-700/60 text-gray-600 dark:text-gray-300 hover:bg-gray-200/70 dark:hover:bg-gray-700"
                          }`}
                        >
                          {option.label}
                          {(option.count > 0 ||
                            (isFullPaperPypCategory(level.parent) &&
                              !option.isSynthetic)) && (
                            <span
                              className={`ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                                isActive
                                  ? "bg-white/20 text-white"
                                  : "bg-gray-200/70 dark:bg-gray-600 text-gray-500 dark:text-gray-300"
                              }`}
                            >
                              {option.count}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))}

              {!showingEvents && pypYears.length > 0 && (
                <label className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-3 py-2.5 text-xs font-semibold text-gray-700 dark:border-gray-700/60 dark:text-gray-200 sm:px-4">
                  Recruitment year
                  <select
                    value={activePypYear}
                    onChange={(event) => setSelectedPypYear(event.target.value)}
                    className="rounded-lg border border-gray-200 bg-white px-2 py-1.5 dark:border-gray-600 dark:bg-gray-800"
                  >
                    <option value="all">All years</option>
                    {pypYears.map((year) => (
                      <option key={year} value={year}>
                        {year}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {/* Tests - Single Column Layout with Animation (Limit 5 per page) */}
              <div className="py-3 px-2 sm:px-3">
                {showingEvents ? (
                  <section
                    aria-label="Scheduled live events"
                    className="space-y-3"
                  >
                    <p className="text-xs text-gray-600 dark:text-gray-400 px-2">
                      Scheduled events are available for a limited time and are
                      not included in the permanent test count.
                    </p>
                    {stageEvents.map((test) => (
                      <TestCard
                        key={test.id || test._id}
                        test={test}
                        seriesId={series.slug || series._id || seriesId}
                        series={series}
                        user={user}
                        onRegister={() => registerForEvent(test)}
                        isRegistered={eventRegistered(test)}
                        isRegistering={
                          registeringEvent !== null &&
                          String(
                            test.liveTestId ??
                              test.live_test_id ??
                              test.public_id ??
                              test.id ??
                              test._id,
                          ) === registeringEvent
                        }
                      />
                    ))}
                    <Link
                      to="/live-tests"
                      className="block text-sm font-semibold text-brand-start px-2 py-1"
                    >
                      View live test schedule
                    </Link>
                  </section>
                ) : paginatedTests.length > 0 ? (
                  <>
                    <div
                      key={`${animateKey}-${currentPage}`}
                      className="space-y-3 animate-fadeIn"
                    >
                      {paginatedTests.map((test, index) => (
                        <div
                          key={test._id || test.id}
                          className="animate-slideUp"
                          style={{ animationDelay: `${index * 0.05}s` }}
                        >
                          <TestCard
                            test={test}
                            seriesId={series.slug || series._id || seriesId}
                            series={series}
                            user={user}
                          />
                        </div>
                      ))}
                    </div>

                    {/* Pagination Controls (Show at most 3 page numbers at a time) */}
                    {totalTestPages > 1 &&
                      (() => {
                        // Calculate 3-page window around currentPage
                        let startPage = Math.max(1, currentPage - 1);
                        const endPage = Math.min(totalTestPages, startPage + 2);
                        if (endPage - startPage < 2) {
                          startPage = Math.max(1, endPage - 2);
                        }
                        const visiblePages = [];
                        for (let p = startPage; p <= endPage; p++) {
                          visiblePages.push(p);
                        }

                        return (
                          <div className="flex flex-nowrap items-center justify-between gap-1.5 sm:gap-3 pt-4 mt-4 border-t border-gray-100 dark:border-gray-700/60 px-2 sm:px-4">
                            <button
                              type="button"
                              aria-label="Previous page"
                              onClick={() =>
                                setCurrentPage((p) => Math.max(1, p - 1))
                              }
                              disabled={currentPage === 1}
                              className="shrink-0 px-1.5 sm:px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer shadow-xs whitespace-nowrap"
                            >
                              <ChevronLeft className="w-4 h-4 shrink-0" />
                              <span className="hidden sm:inline">Previous</span>
                            </button>

                            <div className="flex items-center justify-center gap-1 sm:gap-1.5 min-w-0 shrink-0">
                              {/* Jump to first page if window starts after page 1 */}
                              {startPage > 1 && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setCurrentPage(1)}
                                    className="shrink-0 w-7 h-7 md:w-8 md:h-8 rounded-lg text-xs font-bold transition-all cursor-pointer bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700"
                                  >
                                    1
                                  </button>
                                  {startPage > 2 && (
                                    <span className="shrink-0 text-gray-400 dark:text-gray-500 text-xs px-0 sm:px-0.5 leading-none">
                                      ...
                                    </span>
                                  )}
                                </>
                              )}

                              {/* 3 Visible Pages */}
                              {visiblePages.map((page) => (
                                <button
                                  key={page}
                                  type="button"
                                  onClick={() => setCurrentPage(page)}
                                  className={`shrink-0 w-7 h-7 md:w-8 md:h-8 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                    currentPage === page
                                      ? "bg-indigo-600 text-white shadow-xs"
                                      : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700"
                                  }`}
                                >
                                  {page}
                                </button>
                              ))}

                              {/* Jump to last page if window ends before totalTestPages */}
                              {endPage < totalTestPages && (
                                <>
                                  {endPage < totalTestPages - 1 && (
                                    <span className="shrink-0 text-gray-400 dark:text-gray-500 text-xs px-0 sm:px-0.5 leading-none">
                                      ...
                                    </span>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setCurrentPage(totalTestPages)
                                    }
                                    className="shrink-0 w-7 h-7 md:w-8 md:h-8 rounded-lg text-xs font-bold transition-all cursor-pointer bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-200 dark:hover:bg-gray-700"
                                  >
                                    {totalTestPages}
                                  </button>
                                </>
                              )}
                            </div>

                            <button
                              type="button"
                              aria-label="Next page"
                              onClick={() =>
                                setCurrentPage((p) =>
                                  Math.min(totalTestPages, p + 1),
                                )
                              }
                              disabled={currentPage === totalTestPages}
                              className="shrink-0 px-1.5 sm:px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1 transition-all cursor-pointer shadow-xs whitespace-nowrap"
                            >
                              <span className="hidden sm:inline">Next</span>
                              <ChevronRight className="w-4 h-4 shrink-0" />
                            </button>
                          </div>
                        );
                      })()}
                  </>
                ) : (
                  <EmptyState
                    illustration="search"
                    title={
                      isFullPaperPypBranch
                        ? "No full papers published yet"
                        : /mock/i.test(selectedRoot?.label ?? "") &&
                            activeCategoryNode?.count === 0
                          ? "Mock tests coming soon"
                          : "No tests found in this category"
                    }
                    description={
                      isFullPaperPypBranch
                        ? "Choose another year or browse Module PYPs and Sectional PYPs."
                        : /mock/i.test(selectedRoot?.label ?? "") &&
                            activeCategoryNode?.count === 0
                          ? "No mock tests have been published in this category yet. Check back for new tests."
                          : "Try selecting a different test category, tier, or stage to explore available practice tests."
                    }
                    className="py-8"
                  />
                )}
              </div>
            </div>
          </div>

          {/* Right Sidebar - Hidden on Mobile */}
          <TestDetailsSidebar
            user={user}
            userStats={userStats}
            rankingsLoading={rankingsLoading}
            rankings={rankings}
            suggestedSeries={suggestedSeries}
            totalPermanentTests={totalPermanentTests}
            permanentFreeTestsCount={permanentFreeTestsCount}
            series={series}
            permanentTests={permanentTests}
          />
        </div>
      </div>
    </div>
  );
}

export default memo(TestDetails);
