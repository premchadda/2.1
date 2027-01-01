import {
  checkIsPermanentTest,
  checkIsQuiz,
  isPublishedCatalogTest,
} from "../utils/testClassification.js";
import { getTestAccessType } from "../utils/entitlement.js";

const normalizeIdentity = (value) => {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim();
  return normalized || null;
};

const uniqueValues = (values) =>
  Array.from(new Set(values.map(normalizeIdentity).filter(Boolean)));

export const getSeriesIdentityKeys = (series = {}) =>
  uniqueValues(
    [
      series.dbId,
      series._id,
      series.id,
      series.slug,
      series.public_id,
      series.publicId,
      series.seriesId,
      series.series_id,
    ].filter(Boolean),
  );

export const getTestSeriesIdentityKeys = (test = {}) =>
  uniqueValues(
    [
      test.seriesId,
      test.testSeriesId,
      test.series_id,
      test.test_series_id,
      test.seriesSlug,
      test.series_slug,
      test.seriesPublicId,
      test.series_public_id,
      test.series?.id,
      test.series?._id,
      test.series?.dbId,
      test.series?.slug,
      test.series?.public_id,
      test.series?.publicId,
    ].filter(Boolean),
  );

export const testBelongsToSeries = (test = {}, series = {}) => {
  if (!test || !series) return false;
  const seriesKeys = new Set(getSeriesIdentityKeys(series));
  return getTestSeriesIdentityKeys(test).some((key) => seriesKeys.has(key));
};

export const seriesMatches = (left, right) => {
  if (!left || !right) return false;
  const keys = new Set(getSeriesIdentityKeys(left));
  return getSeriesIdentityKeys(right).some((key) => keys.has(key));
};

const prettifyLabel = (value) => {
  if (Array.isArray(value)) {
    return prettifyLabel(value.filter(Boolean).at(-1));
  }

  const label = normalizeIdentity(value);
  if (!label) return "";

  return label.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
};

export const categorizeTestsList = (tests = []) => {
  const pypYears = [];
  let pypCount = 0;
  let liveCount = 0;
  let fullMockCount = 0;
  let quizCount = 0;
  const otherCounts = {};

  tests.forEach((t) => {
    const cat = String(t.categoryName || t.category_name || t.category || "");
    const sub = String(
      t.testCategoryName ||
        t.test_category_name ||
        t.subCategory ||
        t.subcategory ||
        t.sub_category ||
        "",
    );
    const type = String(t.type || "");

    // A previous-year paper is identified by an explicit signal — the PYPs
    // category or an isPyq flag. It used to ALSO be inferred from a bare
    // 4-digit `sub_category`, which misclassifies any test whose sub-category
    // happens to be a year (`tests.year` is populated on non-PYP rows too,
    // which is how mock tests were being counted as PYPs). The year itself now
    // comes from the dedicated year fields rather than a parsed name.
    const isPyq =
      (t.catalogKind ?? t.catalog_kind) === "pyp" ||
      cat.toLowerCase() === "pyps" ||
      t.isPyq === true ||
      t.is_pyq === true;
    const rawYear = t.pyqYear ?? t.pyq_year ?? t.year ?? null;
    const year = Number.isFinite(Number(rawYear)) ? Number(rawYear) : null;

    if (checkIsQuiz(t)) {
      quizCount++;
    } else if (!checkIsPermanentTest(t)) {
      liveCount++;
    } else if (isPyq) {
      pypCount++;
      if (year && !isNaN(year)) pypYears.push(year);
    } else if (
      sub.toLowerCase().includes("full mock") ||
      type.toLowerCase().includes("mock")
    ) {
      fullMockCount++;
    } else {
      const label = prettifyLabel(sub || cat || type || "Mock Tests");
      if (label) otherCounts[label] = (otherCounts[label] || 0) + 1;
    }
  });

  const testTypesMap = {};
  if (pypCount > 0) {
    if (pypYears.length > 0) {
      const minYear = Math.min(...pypYears);
      const maxYear = Math.max(...pypYears);
      const label =
        minYear === maxYear
          ? `Previous Year Papers (${minYear})`
          : `Previous Year Papers (${minYear} - ${maxYear})`;
      testTypesMap[label] = pypCount;
    } else {
      testTypesMap["Previous Year Papers"] = pypCount;
    }
  }

  if (liveCount > 0) testTypesMap["Live Tests"] = liveCount;
  if (fullMockCount > 0) testTypesMap["Full Mock Tests"] = fullMockCount;
  if (quizCount > 0) testTypesMap["Speed & Topic Quizzes"] = quizCount;
  Object.entries(otherCounts).forEach(([k, v]) => {
    testTypesMap[k] = v;
  });

  return testTypesMap;
};

export const getTestCategoryLabel = (test = {}) => {
  const categoryPathNames = Array.isArray(test.categoryPathNames)
    ? test.categoryPathNames.filter(Boolean)
    : [];

  const sub = test.subCategory || test.subcategory || test.sub_category || "";
  const cat = test.categoryName || test.category_name || test.category || "";

  const isPyq =
    String(cat).toLowerCase() === "pyps" ||
    test.isPyq === true ||
    test.is_pyq === true;
  if (isPyq && sub && /^\d{4}$/.test(String(sub).trim())) {
    return `Previous Year Papers (${String(sub).trim()})`;
  }

  return prettifyLabel(
    test.testCategoryName ||
      test.test_category_name ||
      categoryPathNames.at(-1) ||
      sub ||
      cat ||
      test.type ||
      "Tests",
  );
};

const isFreeTest = (test) => getTestAccessType(test) === "FREE";

// Distinguish an absent aggregate from a real zero. The complete server
// aggregate must not be replaced by a paginated (or stale) catalog sample.
const firstCount = (...values) => {
  for (const value of values) {
    if (
      typeof value !== "number" &&
      (typeof value !== "string" || !value.trim())
    )
      continue;
    const count = Number(value);
    if (Number.isSafeInteger(count) && count >= 0) return count;
  }
  return undefined;
};

const uniqueCatalogRows = (tests, series) => {
  const seen = new Set();
  return (Array.isArray(tests) ? tests : []).filter((test) => {
    if (
      !testBelongsToSeries(test, series) ||
      !isPublishedCatalogTest(test) ||
      test.isPublic === false ||
      test.is_public === false
    ) {
      return false;
    }
    const key = normalizeIdentity(
      test.publicId ??
        test.public_id ??
        test.id ??
        test._id ??
        test.dbId ??
        test.slug,
    );
    if (key && seen.has(key)) return false;
    if (key) seen.add(key);
    return true;
  });
};

const isTransientLabel = (label) => /live|quiz/i.test(label);

const toCountObject = (counts = {}) => {
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) return {};

  return Object.entries(counts).reduce((acc, [key, value]) => {
    const label = key;
    const count = Number(value) || 0;
    if (label && count > 0) {
      acc[label] = count;
    }
    return acc;
  }, {});
};

export const getSeriesTestStats = (series = {}, tests = series.tests) => {
  const publishedRows = uniqueCatalogRows(tests, series);
  const permanentRows = publishedRows.filter(checkIsPermanentTest);
  const serverCounts = series.testCounts ?? series.test_counts;

  // Category aggregates are also authoritative, even when explicitly empty.
  // They include separate live/quiz buckets but never add those buckets to
  // the permanent total used by the series card.
  const testCounts =
    serverCounts &&
    typeof serverCounts === "object" &&
    !Array.isArray(serverCounts)
      ? toCountObject(serverCounts)
      : categorizeTestsList(publishedRows);
  const countedTypes = Object.keys(testCounts);
  const configuredTypes = Array.isArray(series.testTypes || series.test_types)
    ? (series.testTypes || series.test_types).filter(Boolean)
    : [];
  const testTypes = countedTypes.length > 0 ? countedTypes : configuredTypes;

  const totalFromCategories = Object.entries(testCounts).reduce(
    (sum, [label, count]) => sum + (isTransientLabel(label) ? 0 : count),
    0,
  );
  const totalTests =
    firstCount(
      series.permanentTests,
      series.permanent_tests,
      series.totalTests,
      series.total_tests,
      series.testsCount,
      series.tests_count,
    ) ??
    (serverCounts &&
    typeof serverCounts === "object" &&
    !Array.isArray(serverCounts)
      ? totalFromCategories
      : permanentRows.length);
  const freeTests =
    firstCount(series.freeTests, series.free_tests) ??
    permanentRows.filter(isFreeTest).length;

  return {
    ...series,
    totalTests,
    total_tests: totalTests,
    freeTests,
    free_tests: freeTests,
    testCounts,
    testTypes,
  };
};

// The enrolled-series API may provide a complete current permanent count.
// Where not available, the paginated historical attempts are a safe lower
// bound. A historical aggregate (all types) cannot prove current progress.
export const getSeriesCompletedCount = (
  series = {},
  attempts = [],
  tests = [],
) => {
  const authoritative = firstCount(
    series.permanentCompletedTests,
    series.permanent_completed_tests,
  );
  if (authoritative !== undefined) return authoritative;
  const catalogByIdentifier = new Map();
  for (const test of Array.isArray(tests) ? tests : []) {
    for (const key of [
      test.id,
      test._id,
      test.dbId,
      test.publicId,
      test.public_id,
      test.slug,
    ]) {
      if (normalizeIdentity(key))
        catalogByIdentifier.set(normalizeIdentity(key), test);
    }
  }
  const distinct = new Set();
  for (const attempt of Array.isArray(attempts) ? attempts : []) {
    if (!attempt) continue;
    const raw = attempt.rawAttempt || attempt;
    const eligibility =
      attempt.catalogProgressEligible ?? raw.catalogProgressEligible;
    if (eligibility === false) continue;
    const key = normalizeIdentity(
      attempt.testId ??
        attempt.test_id ??
        raw.testId ??
        raw.test_id ??
        attempt.testSlug ??
        raw.testSlug,
    );
    if (!key) continue;
    const test =
      catalogByIdentifier.get(key) ||
      catalogByIdentifier.get(
        normalizeIdentity(attempt.testSlug ?? raw.testSlug),
      );
    if (test) {
      if (
        !testBelongsToSeries(test, series) ||
        !isPublishedCatalogTest(test) ||
        !checkIsPermanentTest(test)
      )
        continue;
    } else if (
      eligibility !== true ||
      (!testBelongsToSeries(attempt, series) &&
        !testBelongsToSeries(raw, series))
    ) {
      continue;
    } else if (
      !checkIsPermanentTest(attempt) ||
      !checkIsPermanentTest(raw) ||
      // Attempt status is not a catalog status. Test status, if supplied, is.
      (attempt.testStatus != null &&
        !isPublishedCatalogTest({ status: attempt.testStatus }))
    ) {
      continue;
    }
    const status = String(attempt.status ?? raw.status ?? "").toLowerCase();
    if (status && !["completed", "submitted", "graded"].includes(status))
      continue;
    distinct.add(
      normalizeIdentity(
        test?.publicId ?? test?.public_id ?? test?.id ?? test?._id ?? key,
      ),
    );
  }
  return distinct.size;
};
