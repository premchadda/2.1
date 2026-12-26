// KaTeX is a large (~300KB) dependency; load it on demand so it is not pulled
// into the backend module graph until math rendering is actually requested.
let katexPromise;
const getKatex = async () => {
  if (!katexPromise) {
    katexPromise = import("katex")
      .then((m) => m.default ?? m)
      .catch((error) => {
        katexPromise = null;
        throw error;
      });
  }
  return katexPromise;
};

const MAX_FORMULA_LENGTH = 2000;
const MAX_RENDER_TEXT_LENGTH = 5000;
const MAX_BATCH = 50;
const MAX_CACHE_ENTRIES = 512;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
const MAX_ENTRY_BYTES = 128 * 1024;
// Cache only deterministic rendered formula fragments (not whole surrounding
// user text); bound both entries and estimated string memory. No persisted
// data, account metadata, tokens, or externally shared cache.
const formulaCache = new Map();
let cacheBytes = 0;
function renderFormula(katex, formula, displayMode, throwOnError) {
  const key = JSON.stringify([displayMode, Boolean(throwOnError), formula]);
  const hit = formulaCache.get(key);
  if (hit) {
    formulaCache.delete(key);
    formulaCache.set(key, hit);
    return hit.result;
  }
  const result = katex.renderToString(formula, {
    displayMode,
    throwOnError,
    output: "htmlAndMathml",
    maxSize: 25,
    maxExpand: 100,
    trust: false,
  });
  const bytes = 2 * (key.length + result.length) + 128;
  if (bytes <= MAX_ENTRY_BYTES) {
    while (
      formulaCache.size >= MAX_CACHE_ENTRIES ||
      cacheBytes + bytes > MAX_CACHE_BYTES
    ) {
      const oldest = formulaCache.keys().next().value;
      cacheBytes -= formulaCache.get(oldest).bytes;
      formulaCache.delete(oldest);
    }
    formulaCache.set(key, { result, bytes });
    cacheBytes += bytes;
  }
  return result;
}
export function getMathCacheStats() {
  return { entries: formulaCache.size, estimatedBytes: cacheBytes };
}

const mathService = {
  async renderMath(text, options = {}) {
    if (typeof text !== "string" || !text) return "";
    if (text.length > MAX_RENDER_TEXT_LENGTH)
      throw new RangeError("Math rendering text exceeds 5000 characters");
    // Plain prose never needs to import KaTeX. Avoid a synchronous renderer
    // module load at first request on text without math delimiters.
    if (!text.includes("$") && !text.includes("\\[") && !text.includes("\\("))
      return text;
    const { displayMode = false, throwOnError = false } = options;
    // The caller's displayMode is an explicit override; when it is not set we
    // infer intent from the delimiter ($$ / \[...\] => display, \(...\)/$...$ => inline).
    const forceDisplay = displayMode === true;
    const katex = await getKatex();

    const processed = text.replace(
      /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$]+)\$/g,
      (match, displayEq, bracketEq, parenEq, inlineEq) => {
        const eq = displayEq || bracketEq || parenEq || inlineEq;
        if (!eq || eq.length > MAX_FORMULA_LENGTH) return match;
        // Skip pure-currency/arithmetic fragments ("$5 and $10", "$100") —
        // no letters/backslash/operators that need TeX, so leave as-is
        // instead of burning a KaTeX parse that fails anyway.
        if (
          !displayEq &&
          !bracketEq &&
          !parenEq &&
          /^[\d\s.,₹$+\-*/()]+$/.test(eq)
        )
          return match;
        try {
          // No `trust` option: KaTeX escapes HTML by default, and caps prevent
          // macro-expansion DoS on the Node event loop.
          return renderFormula(
            katex,
            eq.trim(),
            forceDisplay ||
              !!displayEq ||
              !!bracketEq ||
              match.startsWith("$$") ||
              match.startsWith("\\["),
            throwOnError,
          );
        } catch {
          return match;
        }
      },
    );

    return processed;
  },

  async renderBatch(texts, options = {}) {
    if (!Array.isArray(texts) || texts.length > MAX_BATCH)
      throw new RangeError("Math batch exceeds 50 items");
    return Promise.all(texts.map((text) => this.renderMath(text, options)));
  },

  async validateMathExpression(expression) {
    if (
      typeof expression !== "string" ||
      expression.length === 0 ||
      expression.length > MAX_FORMULA_LENGTH
    )
      return { valid: false, error: "Expression must be 1–2000 characters" };
    const katex = await getKatex();
    try {
      katex.renderToString(expression, {
        throwOnError: true,
        maxSize: 25,
        maxExpand: 100,
        trust: false,
      });
      return { valid: true };
    } catch (err) {
      return { valid: false, error: err.message };
    }
  },
};

export default mathService;
