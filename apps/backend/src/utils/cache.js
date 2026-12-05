import { invalidateResponseCache } from "../middleware/responseCache.middleware.js";

const studyCacheResetters = new Set();
const practiceCacheResetters = new Set();

export const STUDY_CACHE_NAMESPACES = Object.freeze([
  "study-materials",
  "study-material-detail",
  "study-videos-hierarchical",
  "study-material-chapters",
]);

export const PRACTICE_CACHE_NAMESPACES = Object.freeze([
  "practice-tree",
  "practice-subjects",
  "practice-sessions-active",
  "practice-mistakes-count",
  "practice-dashboard",
]);

export function registerStudyCacheReset(fn) {
  if (typeof fn === "function") studyCacheResetters.add(fn);
}

export function registerPracticeCacheReset(fn) {
  if (typeof fn === "function") practiceCacheResetters.add(fn);
}

export async function invalidateStudyCaches() {
  for (const reset of studyCacheResetters) {
    try {
      reset();
    } catch {
      // Non-fatal
    }
  }
  await Promise.allSettled(
    STUDY_CACHE_NAMESPACES.map((ns) => invalidateResponseCache(ns)),
  );
}

export async function invalidatePracticeCaches() {
  for (const reset of practiceCacheResetters) {
    try {
      reset();
    } catch {
      // Non-fatal
    }
  }
  await Promise.allSettled(
    PRACTICE_CACHE_NAMESPACES.map((ns) => invalidateResponseCache(ns)),
  );
}

export async function invalidateCurriculumCaches() {
  await Promise.allSettled([
    invalidateStudyCaches(),
    invalidatePracticeCaches(),
  ]);
}

export { invalidateResponseCache };
