/**
 * Cloze blank tokens for shared passages and questions.
 *
 * Authors mark blanks inline as {{blank:N}} (N = 1-based blank number).
 * The token is stored verbatim in content; renderers convert it to a
 * visible blank span before sanitizing. passage_blanks rows are derived
 * from these tokens on the backend whenever a passage is saved.
 */

export const CLOZE_BLANK_PATTERN = /\{\{blank:([0-9]+)\}\}/g;

export const clozeBlankToken = (key) => `{{blank:${key}}}`;

/** Ordered unique blank keys found in a text fragment. */
export const extractClozeBlankKeys = (text) => {
  if (typeof text !== "string" || !text) return [];
  const keys = [];
  const seen = new Set();
  for (const match of text.matchAll(CLOZE_BLANK_PATTERN)) {
    const key = match[1];
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
};

/** Next unused blank number (max existing + 1, minimum 1). */
export const nextClozeBlankKey = (text) => {
  const keys = extractClozeBlankKeys(text).map(Number);
  return keys.length ? Math.max(...keys) + 1 : 1;
};

/**
 * Replace blank tokens with a styled placeholder span. The span uses only
 * class/data-blank attributes so it survives the strict sanitizers
 * (frontend allows data attributes; canonical strips data-* but keeps the
 * span and class, which is sufficient for display).
 */
export const renderClozeBlanks = (html) => {
  if (typeof html !== "string" || !html) return html ?? "";
  return html.replace(
    CLOZE_BLANK_PATTERN,
    (_match, key) =>
      ` <span class="cloze-blank" data-blank="${key}">(${key}) ______</span> `,
  );
};
