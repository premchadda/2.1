/**
 * Search Utilities - Fuzzy matching, multi-token search, ranking, and search history
 */

const RECENT_SEARCHES_KEY = "trstprep_admin_recent_searches";
const MAX_RECENT_SEARCHES = 8;

// Admin search historically supports typo matching and a default 50-result
// limit. Keep that policy here; use the shared ranking implementation.
import {
  normalizeSearchText,
  calculateFuzzyScore as sharedFuzzyScore,
  filterAndRank as sharedFilterAndRank,
  levenshteinDistance,
} from "@trstprep/shared-hooks/searchUtils";

export { normalizeSearchText, levenshteinDistance };

export function calculateFuzzyScore(query, target) {
  return sharedFuzzyScore(query, target, true);
}

export function filterAndRank(items, query, getFields, options = {}) {
  return sharedFilterAndRank(items, query, getFields, {
    ...options,
    maxResults: options.maxResults ?? 50,
    allowTypos: true,
  });
}

/**
 * Splits a text into matched and non-matched chunks for visual highlight rendering.
 * Returns array of { text: string, match: boolean }
 */
export function getHighlightedParts(text, query) {
  if (!text) return [{ text: "", match: false }];
  if (!query || !query.trim()) return [{ text: String(text), match: false }];

  const str = String(text);
  const tokens = normalizeSearchText(query).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [{ text: str, match: false }];

  const regexPattern = tokens
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("|");
  if (!regexPattern) return [{ text: str, match: false }];

  const regex = new RegExp(`(${regexPattern})`, "gi");
  const parts = [];
  let lastIndex = 0;

  str.replace(regex, (match, p1, offset) => {
    if (offset > lastIndex) {
      parts.push({ text: str.slice(lastIndex, offset), match: false });
    }
    parts.push({ text: match, match: true });
    lastIndex = offset + match.length;
    return match;
  });

  if (lastIndex < str.length) {
    parts.push({ text: str.slice(lastIndex), match: false });
  }

  return parts;
}

/**
 * Search History Persistence in LocalStorage
 */
export function getRecentSearches() {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT_SEARCHES) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(query) {
  if (!query || typeof query !== "string") return;
  const clean = query.trim();
  if (!clean || clean.length < 2) return;

  try {
    const existing = getRecentSearches();
    const filtered = existing.filter(
      (q) => q.toLowerCase() !== clean.toLowerCase(),
    );
    const updated = [clean, ...filtered].slice(0, MAX_RECENT_SEARCHES);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage errors
  }
}

export function removeRecentSearch(query) {
  try {
    const existing = getRecentSearches();
    const updated = existing.filter((q) => q !== query);
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // ignore
  }
}
