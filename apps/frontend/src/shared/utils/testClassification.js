/**
 * Shared test classification utilities — single source of truth for
 * determining test type (live, quiz, upcoming, expired) and extracting
 * date fields. All pages must import from here instead of re-implementing
 * the logic inline (was causing 5+ different isLive definitions).
 *
 * Canonical field priority: camelCase first, then snake_case, then aliases.
 */

/**
 * Known legacy and canonical identifiers for the Live Tests & Quizzes category.
 */
export const LIVE_CATEGORY_IDS = new Set([20, "20"]);

/**
 * Checks whether a test belongs to a live test category by ID or slug.
 */
// Series catalogs contain permanent papers only. Recognize legacy labels
// as a fallback for cached category aggregates and empty taxonomy branches.
export const isTransientCatalogLabel = (label) =>
  /(^|[^a-z])(live|quiz(?:zes)?)([^a-z]|$)/i.test(String(label ?? ""));

export const isLiveCategory = (test) => {
  if (!test) return false;
  const catId =
    test.test_category_id ??
    test.testCategoryId ??
    test.categoryId ??
    test.category_id;
  if (catId != null && LIVE_CATEGORY_IDS.has(Number(catId) || catId))
    return true;
  const catSlug = String(
    test.category || test.categorySlug || test.category_slug || "",
  ).toLowerCase();
  return (
    catSlug === "live" ||
    catSlug === "live-tests" ||
    catSlug === "live-quizzes" ||
    catSlug === "live-arena"
  );
};

// Read-only public catalog eligibility. Legacy rows with no status are
// supported, but explicitly hidden/deleted rows never contribute to counts.
export const isPublishedCatalogTest = (
  test,
  { allowScheduled = false } = {},
) => {
  if (
    !test ||
    test.isActive === false ||
    test.is_active === false ||
    test.isDeleted === true ||
    test.is_deleted === true ||
    test.isPublic === false ||
    test.is_public === false
  )
    return false;
  const status = String(test.status ?? "")
    .trim()
    .toLowerCase();
  return (
    !status ||
    status === "published" ||
    status === "active" ||
    (allowScheduled && (status === "scheduled" || status === "live"))
  );
};

const catalogKindOf = (test) =>
  String(test?.catalogKind ?? test?.catalog_kind ?? "").toLowerCase();
const CATALOG_KINDS = new Set(["quiz", "live", "pyp", "mock", "other"]);

export const checkIsLive = (test) => {
  if (!test) return false;
  const kind = catalogKindOf(test);
  if (kind === "live") return true;
  if (CATALOG_KINDS.has(kind) && kind !== "quiz") return false;
  const types = [test.type, test.test_type, test.testType].map((value) =>
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );
  return (
    types.some((type) => ["live", "live-test", "live-tests"].includes(type)) ||
    test.isLive === true ||
    test.is_live === true ||
    test.type === "live" ||
    test.type === "live-tests" ||
    test.test_type === "live" ||
    test.test_type === "live-tests" ||
    test.testType === "live" ||
    test.testType === "live-tests" ||
    isLiveCategory(test) ||
    test.category === "live-tests" ||
    String(test.subCategory || test.sub_category || "")
      .toLowerCase()
      .includes("live") ||
    (Array.isArray(test.tags) &&
      test.tags.some((t) => {
        const tag = String(t).toLowerCase();
        return (
          tag === "live" ||
          tag === "live-tests" ||
          tag === "live-quiz" ||
          tag === "live-quizzes"
        );
      })) ||
    test.source === "live-tests" ||
    String(test.seriesTitle || "")
      .toLowerCase()
      .includes("live") ||
    String(test.title || test.testTitle || "")
      .toLowerCase()
      .includes("live test") ||
    String(test.title || test.testTitle || "")
      .toLowerCase()
      .includes("live quiz")
  );
};

export const checkIsQuiz = (test) => {
  if (!test) return false;
  const kind = catalogKindOf(test);
  if (CATALOG_KINDS.has(kind)) return kind === "quiz";
  if (
    test.itemType === "quiz" ||
    test.item_type === "quiz" ||
    test.isQuiz === true ||
    test.is_quiz === true
  )
    return true;
  const types = [test.type, test.test_type, test.testType].map((value) =>
    String(value ?? "")
      .trim()
      .toLowerCase(),
  );
  const category = String(test.category || "").toLowerCase();
  const subCategory = String(
    test.subCategory || test.sub_category || "",
  ).toLowerCase();
  const tags = Array.isArray(test.tags)
    ? test.tags.map((t) => String(t).toLowerCase())
    : [];
  return (
    types.some((type) =>
      ["quiz", "quizzes", "live-quiz", "live-quizzes"].includes(type),
    ) ||
    category.includes("quiz") ||
    subCategory.includes("quiz") ||
    [
      "quiz",
      "quizzes",
      "live-quiz",
      "live-quizzes",
      "daily-quiz",
      "speed-quiz",
    ].some((t) => tags.includes(t))
  );
};

export const checkIsPermanentTest = (test) => {
  if (!test || checkIsLive(test) || checkIsQuiz(test)) return false;
  const type = String(
    test.type || test.test_type || test.testType || "",
  ).toLowerCase();
  const cat = String(test.category || "").toLowerCase();
  if (
    ["live-tests", "live", "quiz", "live-quiz", "live-quizzes"].includes(
      type,
    ) ||
    ["live-tests", "live", "quiz"].includes(cat)
  )
    return false;
  if (isLiveCategory(test)) return false;
  return true;
};

export const checkIsUpcoming = (test) => {
  if (!test) return false;
  if (checkIsComingSoon(test)) return checkIsLive(test) || checkIsQuiz(test);
  const dateVal = getTestStartDate(test);
  if (!dateVal) return false;
  const d = new Date(dateVal);
  return !isNaN(d.getTime()) && d > new Date();
};

export const checkIsLiveExpired = (test) => {
  if (!test || checkIsComingSoon(test)) return false;
  if (test.status === "expired") return true;
  const endDate = getTestEndDate(test);
  if (endDate) {
    const d = new Date(endDate);
    if (!isNaN(d.getTime())) return d <= new Date();
  }
  // Live/quiz items often carry only a start date (no explicit end field).
  // The card display already synthesizes end = start + duration ("Till: …"),
  // so expiry must use the same effective end — otherwise a long-past live
  // quiz renders "Till: <past>" yet stays joinable/recommended forever.
  // Scoped to live/quiz items only: regular mock tests must never expire.
  if (checkIsLive(test) || checkIsQuiz(test)) {
    const eff = getEffectiveTestEndDate(test);
    if (eff) return eff <= new Date();
  }
  return false;
};

export const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

const getExplicitScheduleStartDate = (test) => {
  if (!test) return null;
  return (
    test.startTime ||
    test.start_time ||
    test.scheduledAt ||
    test.scheduled_at ||
    test.liveSchedule ||
    test.live_schedule ||
    test.dateStart ||
    test.date_start ||
    null
  );
};

// Series details advertise only explicitly scheduled, public events until
// their scheduled end. A creation/publication date is not a schedule.
export const getPublicScheduledEventEnd = (test, now = Date.now()) => {
  if (
    !isPublishedCatalogTest(test, { allowScheduled: true }) ||
    !(checkIsLive(test) || checkIsQuiz(test))
  )
    return null;
  if (checkIsComingSoon(test))
    return test.eventWindow === "announced" ? Infinity : null;
  const rawStart = getExplicitScheduleStartDate(test);
  if (!rawStart) return null;
  const start = new Date(rawStart).getTime();
  if (!Number.isFinite(start)) return null;
  const rawEnd = getTestEndDate(test);
  const duration = Number(
    test.duration ?? test.durationMinutes ?? test.duration_minutes,
  );
  const end = rawEnd
    ? new Date(rawEnd).getTime()
    : Number.isFinite(duration) && duration > 0
      ? start + duration * 60_000
      : NaN;
  return Number.isFinite(end) && end > start && end > now ? end : null;
};

export const getEffectiveTestEndDate = (test) => {
  const endDate = getTestEndDate(test);
  if (endDate) {
    const d = new Date(endDate);
    if (!isNaN(d.getTime())) return d;
  }
  // Only synthesize end = start + duration from publishedAt/createdAt for
  // live tests; evergreen catalog quizzes without explicit schedule fields
  // must not expire after 60m or archive after 7d.
  const isLiveItem =
    checkIsLive(test) || isLiveCategory(test) || test?.type === "live-tests";
  const startDate = isLiveItem
    ? getTestStartDate(test)
    : getExplicitScheduleStartDate(test);
  if (startDate) {
    const s = new Date(startDate);
    if (!isNaN(s.getTime())) {
      const durationMins = Number(
        test.duration || test.durationMinutes || test.duration_minutes || 60,
      );
      return new Date(s.getTime() + durationMins * 60000);
    }
  }
  return null;
};

export const checkIsPostLiveWindow = (test) => {
  if (!test) return false;
  const isLiveItem =
    checkIsLive(test) ||
    checkIsQuiz(test) ||
    test.type === "live-tests" ||
    isLiveCategory(test);
  if (!isLiveItem) return false;
  const end = getEffectiveTestEndDate(test);
  if (!end) return false;
  const now = new Date();
  return now > end && now <= new Date(end.getTime() + SEVEN_DAYS_MS);
};

export const checkIsArchivedLive = (test) => {
  if (!test) return false;
  const isLiveItem =
    checkIsLive(test) ||
    checkIsQuiz(test) ||
    test.type === "live-tests" ||
    isLiveCategory(test);
  if (!isLiveItem) return false;
  const end = getEffectiveTestEndDate(test);
  if (!end) return false;
  return new Date() > new Date(end.getTime() + SEVEN_DAYS_MS);
};

export const checkIsSolutionExpired = (test) => checkIsArchivedLive(test);

export const checkShouldShowInLiveOrSeriesListing = (test) => {
  if (!test) return true;
  const isLiveItem =
    checkIsLive(test) ||
    checkIsQuiz(test) ||
    test.type === "live-tests" ||
    isLiveCategory(test);
  return !isLiveItem || !checkIsArchivedLive(test);
};

export const checkIsLiveOngoing = (test) => {
  if (!test || !checkIsLive(test)) return false;
  if (checkIsLiveExpired(test) || checkIsUpcoming(test)) return false;
  return true;
};

// Only the administrator's explicit flag controls readiness; a date never clears it.
export const checkIsComingSoon = (test) =>
  test?.isComingSoon === true || test?.is_coming_soon === true;

export const getTestStartDate = (test) => {
  if (!test || checkIsComingSoon(test)) return null;
  return (
    test.startTime ||
    test.start_time ||
    test.scheduledAt ||
    test.scheduled_at ||
    test.liveSchedule ||
    test.live_schedule ||
    test.dateStart ||
    test.date_start ||
    test.publishedAt ||
    test.published_at ||
    test.createdAt ||
    test.created_at ||
    null
  );
};

export const getTestEndDate = (test) => {
  if (!test || checkIsComingSoon(test)) return null;
  return (
    test.endTime ||
    test.end_time ||
    test.scheduledEnd ||
    test.scheduled_end ||
    test.dateEnd ||
    test.date_end ||
    test.expiredAt ||
    test.expired_at ||
    test.availability?.scheduledEnd ||
    test.availability?.availableTill ||
    null
  );
};

// An availability window is distinct from the paper's attempt duration.
// Prefer the actual contest/session end; only derive a legacy end from an
// explicitly configured duration (never from a publication/creation date).
export const getLiveAvailabilityWindow = (test) => {
  if (!test || checkIsComingSoon(test)) return null;
  const rawStart = getExplicitScheduleStartDate(test);
  if (!rawStart) return null;
  const start = new Date(rawStart).getTime();
  const rawEnd = getTestEndDate(test);
  const duration = Number(test.duration ?? test.durationMinutes ?? test.duration_minutes);
  const end = rawEnd
    ? new Date(rawEnd).getTime()
    : Number.isFinite(duration) && duration > 0
      ? start + duration * 60_000
      : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    ? { start, end }
    : null;
};

const availabilityFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: true,
});

// Coming Soon is always pending readiness. Its published event window is
// display-only and never used by attempt, expiry, or admission classifiers.
export const getAnnouncementAvailabilityWindow = (test) => {
  if (!checkIsComingSoon(test) || !(checkIsLive(test) || checkIsQuiz(test))) return null;
  const schedule = test.announcementSchedule;
  if (!schedule?.startsAt || !schedule?.endsAt) return null;
  const start = new Date(schedule.startsAt).getTime();
  const end = new Date(schedule.endsAt).getTime();
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
};

export const formatAnnouncementSchedule = (test, now = Date.now()) => {
  const window = getAnnouncementAvailabilityWindow(test);
  if (!window) return null;
  const { start, end } = window;
  const range = `${availabilityFormatter.format(start)} to ${availabilityFormatter.format(end)} IST`;
  return now >= end
    ? `Planned: ${range} · Awaiting reschedule`
    : `Planned availability: ${range}`;
};

export const formatAvailabilityWindow = (window, now = Date.now()) => {
  if (!window) return null;
  const { start, end } = window;
  const from = availabilityFormatter.format(start);
  const till = availabilityFormatter.format(end);
  if (now < start) return `Available from ${from} to ${till} IST`;
  if (now < end) return `Available until ${till} IST`;
  return `Ended on ${till} IST`;
};

export const formatDateRange = (startDate, endDate, durationMins = 60) => {
  if (!startDate) return null;
  const start = new Date(startDate).getTime();
  const end = endDate ? new Date(endDate).getTime() : start + Number(durationMins) * 60_000;
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    ? formatAvailabilityWindow({ start, end })
    : null;
};

export const getTimeUntil = (dateStr) => {
  if (!dateStr) return "";
  const diff = new Date(dateStr) - new Date();
  if (diff <= 0) return "Live Now!";
  const hours = Math.floor(diff / 3600000);
  const minutes = Math.floor((diff % 3600000) / 60000);
  if (hours > 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
};

export const getTestId = (test) =>
  String(
    test?.public_id_uuid ||
      test?.public_id ||
      test?.uuid ||
      test?.id ||
      test?._id ||
      test?.slug ||
      "",
  );

export const standardSectionOrderMap = {
  reasoning: 1,
  "general intelligence & reasoning": 1,
  "general intelligence and reasoning": 1,
  "general intelligence": 1,
  "logical reasoning": 1,
  "general awareness": 2,
  "general knowledge": 2,
  gk: 2,
  "current affairs": 2,
  "quantitative aptitude": 3,
  mathematics: 3,
  math: 3,
  maths: 3,
  arithmetic: 3,
  "english language": 4,
  "english comprehension": 4,
  english: 4,
};

export const normalizeTestQuestions = (
  rawQuestions,
  testData,
  { preserveOrder = false } = {},
) => {
  let finalQuestions = Array.isArray(rawQuestions) ? [...rawQuestions] : [];
  if (finalQuestions.length === 0) return [];

  const testSections =
    Array.isArray(testData?.sections) && testData.sections.length > 0
      ? testData.sections
      : typeof testData?.testSections === "string" &&
          testData.testSections.trim()
        ? testData.testSections.split(",").map((s) => ({ name: s.trim() }))
        : testData?.totalQuestions === 100 || finalQuestions.length === 100
          ? [
              { name: "General Intelligence & Reasoning", questionCount: 25 },
              { name: "General Awareness", questionCount: 25 },
              { name: "Quantitative Aptitude", questionCount: 25 },
              { name: "English Comprehension", questionCount: 25 },
            ]
          : null;

  const hasExplicitSections = finalQuestions.some(
    (q) => q.section && q.section !== "General" && q.section !== "Full Test",
  );

  if (!hasExplicitSections && testSections && testSections.length > 1) {
    const totalQ = finalQuestions.length;
    const qPerSec = Math.floor(totalQ / testSections.length);
    finalQuestions = finalQuestions.map((q, idx) => {
      let accumulated = 0;
      let assignedSection =
        testSections[testSections.length - 1]?.name ||
        (typeof testSections[testSections.length - 1] === "string"
          ? testSections[testSections.length - 1]
          : "General");
      for (let sIdx = 0; sIdx < testSections.length; sIdx++) {
        const secCount =
          testSections[sIdx]?.questionCount ||
          (sIdx === testSections.length - 1
            ? totalQ - qPerSec * (testSections.length - 1)
            : qPerSec);
        if (idx < accumulated + secCount) {
          assignedSection =
            testSections[sIdx]?.name ||
            (typeof testSections[sIdx] === "string"
              ? testSections[sIdx]
              : "General");
          break;
        }
        accumulated += secCount;
      }
      return {
        ...q,
        section: assignedSection,
        subject: q.subject || assignedSection,
      };
    });
  } else {
    finalQuestions = finalQuestions.map((q) => {
      const rawSection = q.section || q.subject || "General";
      return { ...q, section: rawSection, subject: q.subject || rawSection };
    });
  }

  if (preserveOrder) return finalQuestions;

  const configuredOrder = new Map();
  (testSections || []).forEach((section, index) => {
    const name = typeof section === "string" ? section : section?.name;
    if (name) configuredOrder.set(String(name).toLowerCase().trim(), index);
  });

  const getSecOrder = (name) => {
    const key = (name || "").toLowerCase().trim();
    return configuredOrder.has(key)
      ? configuredOrder.get(key)
      : (standardSectionOrderMap[key] ?? 99);
  };

  finalQuestions.sort((a, b) => {
    const orderDiff = getSecOrder(a.section) - getSecOrder(b.section);
    if (orderDiff !== 0) return orderDiff;
    const numA = Number(
      a.questionNumber ??
        a.question_number ??
        a.orderIndex ??
        a.order_index ??
        0,
    );
    const numB = Number(
      b.questionNumber ??
        b.question_number ??
        b.orderIndex ??
        b.order_index ??
        0,
    );
    if (numA !== 0 && numB !== 0 && numA !== numB) return numA - numB;
    return 0;
  });

  return finalQuestions;
};
