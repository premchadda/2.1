import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createBoundedTextCache } from "@trstprep/shared-config/src/boundedTextCache.js";
// `?url` makes Vite emit katex.min.css as a standalone asset and hand us its
// hashed URL, WITHOUT pulling it into any CSS bundle for this module's importers.
import katexCssHref from "katex/dist/katex.min.css?url";
import { sanitizeHtml, decodeHtmlEntities } from "../lib/htmlSanitizer";

/**
 * KaTeX stylesheet is injected lazily, exactly once, inside the same dynamic
 * `import("katex")` resolution below (see loadKatex()).
 *
 * NOTE: this file used to carry a top-level `import "katex/dist/katex.min.css"`,
 * which put the ~23KB stylesheet into the initial CSS graph for every route that
 * imports MathRenderer — even routes with no math at all. A comment in main.jsx
 * claimed "KaTeX CSS loaded dynamically in MathRenderer only when needed"; that
 * was factually wrong. Both the JS and the CSS are now lazy.
 *
 * No flash of unstyled math: the <link> request starts in the same tick that
 * katex resolves, and we await it before renderToString() output is committed,
 * so KaTeX markup is never painted without its stylesheet.
 *
 * …but that await is BOUNDED. An unbounded wait is a correctness bug, not just a
 * test annoyance:
 *   - In the browser, a stalled/slow/blocked CSS request (flaky CDN, offline
 *     reload, aggressive proxy) would leave the question permanently blank —
 *     `setHtml` never runs, so the candidate sees nothing at all.
 *   - In happy-dom/jsdom the <link> never fires load or error AT ALL, so every
 *     MathRenderer test rendered empty (6 suites, incl. PracticeSessionCanvas,
 *     ReattemptMode, TestPaperPdfExport).
 * The stylesheet is a small same-origin build asset (not a third-party CDN), so
 * in practice it is already in the HTTP cache by the time any math renders and
 * resolves on the `load` path. This timeout is only the worst-case ceiling.
 */
const KATEX_STYLESHEET_TIMEOUT_MS = 300;

let katexStylesheetPromise = null;

function ensureKatexStylesheet() {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return Promise.resolve();
  }
  if (!katexStylesheetPromise) {
    katexStylesheetPromise = new Promise((resolve) => {
      if (document.getElementById("katex-stylesheet")) {
        resolve();
        return;
      }
      const link = document.createElement("link");
      link.id = "katex-stylesheet";
      link.rel = "stylesheet";
      link.href = katexCssHref;
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, KATEX_STYLESHEET_TIMEOUT_MS);
      link.onload = finish;
      link.onerror = finish;
      document.head.appendChild(link);
    });
  }
  return katexStylesheetPromise;
}

let katexModulePromise = null;
let katexInstance = null;

function loadKatex() {
  if (katexInstance) return Promise.resolve(katexInstance);
  if (!katexModulePromise) {
    katexModulePromise = Promise.all([
      import("katex"),
      import("katex/contrib/mhchem").catch(() => null),
      import("katex/contrib/copy-tex").catch(() => null),
      ensureKatexStylesheet(),
    ]).then(([mod]) => {
      katexInstance = mod.default ?? mod;
      return katexInstance;
    });
  }
  return katexModulePromise;
}

// Maps common Unicode superscripts, subscripts, Greek letters, and math symbols to LaTeX
const UNICODE_MATH_MAP = {
  "−": "-",
  "×": "\\times ",
  "÷": "\\div ",
  "±": "\\pm ",
  "≠": "\\neq ",
  "≤": "\\le ",
  "≥": "\\ge ",
  "≈": "\\approx ",
  "∞": "\\infty ",
  θ: "\\theta ",
  α: "\\alpha ",
  β: "\\beta ",
  γ: "\\gamma ",
  δ: "\\delta ",
  λ: "\\lambda ",
  π: "\\pi ",
  Δ: "\\Delta ",
  μ: "\\mu ",
  σ: "\\sigma ",
  φ: "\\phi ",
  ω: "\\omega ",
  "²": "^2",
  "³": "^3",
  "⁴": "^4",
  "⁵": "^5",
  "⁶": "^6",
  "⁷": "^7",
  "⁸": "^8",
  "⁹": "^9",
  "⁰": "^0",
  "⁺": "^+",
  "⁻": "^-",
  ⁿ: "^n",
  "₀": "_0",
  "₁": "_1",
  "₂": "_2",
  "₃": "_3",
  "₄": "_4",
  "₅": "_5",
  "₆": "_6",
  "₇": "_7",
  "₈": "_8",
  "₉": "_9",
  ₙ: "_n",
};
const UNICODE_MATH_PATTERN =
  /[−×÷±≠≤≥≈∞θαβγδλπΔμσφω²³⁴⁵⁶⁷⁸⁹⁰⁺⁻ⁿ₀₁₂₃₄₅₆₇₈₉ₙ]|°(?![CFK]\b)/g;

/**
 * Normalizes plain text math expressions, converting trig functions,
 * unicode characters, and stacked multiline fractions into valid LaTeX.
 */
function normalizeMathString(input) {
  if (!input || typeof input !== "string") return "";
  let str = input;

  // Apply unicode replacements
  str = str.replace(UNICODE_MATH_PATTERN, (symbol) =>
    symbol === "°" ? "^\\circ " : UNICODE_MATH_MAP[symbol],
  );

  // Convert raw square root symbols: √16, √(x+y), √x
  str = str.replace(/√\(([^)]+)\)/g, "\\sqrt{$1}");
  str = str.replace(/√([0-9a-zA-Z]+)/g, "\\sqrt{$1}");

  // Convert trig & algebraic functions without backslashes to LaTeX macros
  // ONLY when followed by math syntax ((, ^, _, digit, θ/α/β/°, or short var),
  // avoiding English prose corruption like "2 sec later" -> "2 \sec later".
  str = str.replace(
    /(?<!\\)\b(sin|cos|tan|sec|cosec|csc|cot|log|ln|lim)\b(?=\s*(?:\(|\[|\^|_|[0-9]|°|\\|[θφθαβγxyAB]\b))/gi,
    "\\$1",
  );

  // Detect stacked multiline math fractions (e.g. 5\sin\theta+2\cos\theta \n 5\sin\theta-\cos\theta)
  // or fractions separated by a dashed line:
  // Numerator
  // ---------
  // Denominator
  str = str.replace(
    /([^\n\r]+?)\s*\r?\n\s*-{2,}\s*\r?\n\s*([^\n\r]+)/g,
    (match, num, den) => {
      const trimmedNum = num.trim();
      const trimmedDen = den.trim();
      if (
        isLikelyMathExpression(trimmedNum) &&
        isLikelyMathExpression(trimmedDen)
      ) {
        return `$$\\frac{${trimmedNum}}{${trimmedDen}}$$`;
      }
      return match;
    },
  );

  // Stacked lines without dashed line (2 consecutive pure math lines)
  const lines = str.split(/\r?\n/);
  const newLines = [];
  for (let i = 0; i < lines.length; i++) {
    const current = lines[i].trim();
    const next = lines[i + 1] ? lines[i + 1].trim() : "";

    if (
      current &&
      next &&
      isPureMathLine(current) &&
      isPureMathLine(next) &&
      !current.startsWith("$") &&
      !current.startsWith("<") &&
      !next.startsWith("<")
    ) {
      newLines.push(`$$\\frac{${current}}{${next}}$$`);
      i++; // Skip the next line as it is consumed into the denominator
    } else {
      newLines.push(lines[i]);
    }
  }

  return newLines.join("\n");
}

/**
 * Checks if a string line is a pure mathematical expression without conversational words or HTML tags
 */
function isPureMathLine(text) {
  if (!text || text.length > 120) return false;
  // If it contains any HTML tags, it is NOT pure math — KaTeX must never parse HTML tags as math operators
  if (/<[a-zA-Z/][^>]*>/.test(text)) return false;
  // If it contains natural language words in English or Hindi, it's not a pure math line
  if (
    /[a-zA-Z]{5,}/.test(
      text.replace(
        /\\(sin|cos|tan|sec|cosec|csc|cot|theta|alpha|beta|gamma|lambda|sqrt|frac|times|div|approx|infty|Delta|circ)/g,
        "",
      ),
    )
  ) {
    return false;
  }
  if (/[\u0900-\u097F]/.test(text)) {
    // Has Hindi characters
    return false;
  }
  // Must contain math operators or functions
  return /\\(?:sin|cos|tan|sec|cosec|csc|cot|theta|alpha|beta|gamma|sqrt|frac|times|div|Delta)|[0-9+\-*/=^()_]/.test(
    text,
  );
}

/**
 * Checks if a string contains math symbols
 */
function isLikelyMathExpression(text) {
  if (!text) return false;
  return /\\(?:sin|cos|tan|sec|cosec|csc|cot|theta|alpha|beta|gamma|sqrt|frac|times|div|Delta)|[0-9+\-*/=^()]/.test(
    text,
  );
}

const MAX_FORMULA_LENGTH = 2000;
const renderCache = createBoundedTextCache();
const ESCAPED_DOLLAR_SENTINEL = "\uE000";

function replaceEscapedDollars(str, replacement) {
  if (!str || typeof str !== "string") return "";
  return str.replace(/(\\*)\\\$/g, (match, slashes) =>
    slashes.length % 2 === 0 ? `${slashes}${replacement}` : match,
  );
}

/**
 * Safely renders a LaTeX formula to KaTeX HTML+MathML string
 */
function renderKatexFormula(katex, formula, isDisplay) {
  if (!formula || typeof formula !== "string") return "";
  const restored = formula.replace(/\uE000/g, () => "\\$");
  const trimmed = restored.trim();
  // Formula length guard to prevent client thread exhaustion
  if (trimmed.length > MAX_FORMULA_LENGTH) {
    return restored;
  }
  try {
    return katex.renderToString(trimmed, {
      displayMode: isDisplay,
      throwOnError: false,
      output: "htmlAndMathml",
      maxSize: 25,
      maxExpand: 100,
    });
  } catch {
    return restored;
  }
}

/**
 * Finds and renders all LaTeX formulas (delimited and standalone) in mixed text
 */
function processAndRenderMath(str, katex, defaultDisplay = false) {
  if (!str || typeof str !== "string") return "";
  // Protect escaped literal \$ (even-backslash parity) before normalization and Steps 1–3
  const protectedStr = replaceEscapedDollars(str, ESCAPED_DOLLAR_SENTINEL);
  const normalized = normalizeMathString(protectedStr);

  // Protect generated markup before the standalone pass. KaTeX embeds raw
  // TeX in its MathML annotation; scanning generated HTML again used to
  // render fractions inside that annotation a second time.
  let marker = "<!--trst-math:";
  while (normalized.includes(marker)) marker += "x";
  const fragments = [];
  // 1. Process explicit math delimiters: $$, \[\], \(\), $
  let result = normalized.replace(
    /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$]+?)\$/g,
    (match, block1, block2, inline1, inline2) => {
      const eq = block1 || block2 || inline1 || inline2;
      if (!eq) return match;
      // Guard currency prose like "$5 and $10" or "$100"
      if (
        !block1 &&
        !block2 &&
        !inline1 &&
        (/^[\d\s.,₹$+\-*/()]+$/.test(eq) ||
          /\b(?:and|or|to|per|for|is|was|are)\b/i.test(eq))
      ) {
        return match;
      }
      const isDisplay =
        defaultDisplay ||
        !!block1 ||
        !!block2 ||
        match.startsWith("$$") ||
        match.startsWith("\\[");
      const index =
        fragments.push(renderKatexFormula(katex, eq, isDisplay)) - 1;
      return marker + index + "-->";
    },
  );

  // 2. Process standalone LaTeX expressions without delimiters in mixed text
  // e.g. \frac{a}{b}, \sqrt{x}, \tan\theta = 3/7, 7\tan\theta = 3, \sin^2\theta + \cos^2\theta = 1
  // Regex matches fractions, roots, trig equations, and standalone symbols
  result = result.replace(
    /\\frac\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\\sqrt(?:\[[^\]]*\])?\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}|\b\d*\s*\\(?:sin|cos|tan|sec|cosec|csc|cot)\s*(?:\^?\d*|\^[^{}\s]+|\^\{[^{}]+\})?\s*\\?(?:theta|alpha|beta|gamma|lambda|pi|x|y|z|A|B|C|\d+)?\s*(?:[=+\-*/]\s*[^,\n;।!?.<]+)?|\\(?:theta|alpha|beta|gamma|delta|lambda|pi|Delta|mu|sigma|phi|omega|pm|times|div|neq|le|ge|approx|infty|circ)\b/g,
    (match) => {
      // Don't re-render if inside an already-rendered KaTeX element
      if (match.includes('class="katex"') || match.includes("<span")) {
        return match;
      }
      return renderKatexFormula(katex, match, defaultDisplay);
    },
  );

  if (fragments.length) {
    result = result.replace(
      new RegExp(marker + "(\\d+)-->", "g"),
      (_, index) => fragments[Number(index)],
    );
  }

  // 3. Fallback: if the whole input is a pure single math equation (e.g. in test options like "A. 29/8" or "sqrt(5)")
  if (!result.includes('class="katex"') && isPureMathLine(normalized.trim())) {
    const rendered = renderKatexFormula(
      katex,
      normalized.trim(),
      defaultDisplay,
    );
    if (rendered && rendered.includes('class="katex"')) {
      result = rendered;
    }
  }

  // Restore any remaining prose sentinel tokens back to literal $
  return result.replace(/\uE000/g, "$");
}

function formatExplanationTables(htmlString) {
  if (
    typeof window === "undefined" ||
    !htmlString ||
    !htmlString.includes("<table")
  ) {
    return htmlString;
  }
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlString, "text/html");
    const tables = Array.from(doc.querySelectorAll("table"));
    if (tables.length === 0) return htmlString;

    tables.forEach((table) => {
      const rows = Array.from(table.querySelectorAll("tr"));
      if (rows.length === 2) {
        const headerCells = Array.from(rows[0].querySelectorAll("th, td"));
        const dataCells = Array.from(rows[1].querySelectorAll("td"));

        if (headerCells.length > 0 && headerCells.length === dataCells.length) {
          const headerTexts = headerCells.map((c) =>
            c.textContent.trim().toLowerCase(),
          );

          // Only apply pedagogical layout if structured explanation headers are present
          const isStructuredExplanation = headerTexts.some(
            (t) =>
              t.includes("concept") ||
              t.includes("understanding") ||
              t.includes("application") ||
              t.includes("अवधारणा") ||
              t.includes("समझ") ||
              t.includes("अनुप्रयोग"),
          );

          if (isStructuredExplanation) {
            const container = doc.createElement("div");
            const cols =
              headerCells.length === 2
                ? "md:grid-cols-2"
                : headerCells.length === 3
                  ? "md:grid-cols-3"
                  : "sm:grid-cols-2 lg:grid-cols-4";
            container.className = `pedagogical-grid grid grid-cols-1 ${cols} gap-3 my-3`;

            headerCells.forEach((headerCell, idx) => {
              const headerText = headerCell.textContent.trim();
              const lower = headerText.toLowerCase();

              let icon = "📌";
              let badgeBg = "bg-slate-50 dark:bg-slate-900/60";
              let border = "border-slate-200 dark:border-slate-700";
              let textColor = "text-slate-800 dark:text-slate-200";

              if (lower.includes("concept") || lower.includes("अवधारणा")) {
                icon = "💡";
                badgeBg = "bg-indigo-50/90 dark:bg-indigo-950/40";
                border = "border-indigo-200 dark:border-indigo-800";
                textColor = "text-indigo-700 dark:text-indigo-300";
              } else if (
                lower.includes("understanding") ||
                lower.includes("समझ")
              ) {
                icon = "🎯";
                badgeBg = "bg-amber-50/90 dark:bg-amber-950/40";
                border = "border-amber-200 dark:border-amber-800";
                textColor = "text-amber-700 dark:text-amber-300";
              } else if (
                lower.includes("application") ||
                lower.includes("अनुप्रयोग")
              ) {
                icon = "🚀";
                badgeBg = "bg-emerald-50/90 dark:bg-emerald-950/40";
                border = "border-emerald-200 dark:border-emerald-800";
                textColor = "text-emerald-700 dark:text-emerald-300";
              }

              const card = doc.createElement("div");
              card.className = `p-3.5 rounded-xl border ${border} ${badgeBg} flex flex-col justify-start`;

              const title = doc.createElement("div");
              title.className = `text-xs font-bold uppercase tracking-wider ${textColor} mb-2 flex items-center gap-1.5`;
              const iconSpan = doc.createElement("span");
              iconSpan.textContent = icon;
              const textSpan = doc.createElement("span");
              textSpan.textContent = headerText;
              title.appendChild(iconSpan);
              title.appendChild(textSpan);

              const body = doc.createElement("div");
              body.className =
                "text-xs text-slate-700 dark:text-slate-300 leading-relaxed flex-1 space-y-1";
              body.innerHTML = dataCells[idx].innerHTML;

              card.appendChild(title);
              card.appendChild(body);
              container.appendChild(card);
            });

            table.parentNode.replaceChild(container, table);
            return;
          }
        }
      }

      // Standard tables: wrap in overflow container
      if (
        !table.parentElement ||
        !table.parentElement.classList.contains("overflow-x-auto")
      ) {
        const wrapper = doc.createElement("div");
        wrapper.className = "overflow-x-auto my-2.5";
        table.className =
          "w-full text-xs text-left border-collapse border border-slate-200 dark:border-slate-700 rounded-lg overflow-hidden";
        table.parentNode.insertBefore(wrapper, table);
        wrapper.appendChild(table);
      }
    });

    return doc.body.innerHTML;
  } catch {
    return htmlString;
  }
}

function hasMathMarkup(str) {
  if (!str) return false;
  const withoutEscapedDollars = replaceEscapedDollars(str, "");
  return /[$|\\]|\u2212|[×÷±≠≤≥≈∞°]|[²³⁴⁵⁶⁷⁸⁹⁰⁺⁻ⁿ]|[₀₁₂₃₄₅₆₇₈₉ₙ]|√|<table/i.test(
    withoutEscapedDollars,
  );
}

function formatAndSanitize(decodedInput, katex, display) {
  const nfcInput =
    typeof decodedInput === "string" ? decodedInput.normalize("NFC") : "";
  const cacheKey = `${katex ? 1 : 0}:${display ? 1 : 0}:${nfcInput}`;
  const cached = renderCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }
  const renderedMath = katex
    ? processAndRenderMath(nfcInput, katex, display)
    : replaceEscapedDollars(nfcInput, "$");
  const formattedTables = formatExplanationTables(renderedMath);
  const sanitized = sanitizeHtml(formattedTables);
  renderCache.set(cacheKey, sanitized);
  return sanitized;
}

function MathRenderer({
  text,
  content,
  children,
  display = false,
  className = "",
}) {
  const ref = useRef(null);
  const rawInput =
    text ?? content ?? (typeof children === "string" ? children : "") ?? "";

  const decodedInput = useMemo(
    () => (rawInput ? decodeHtmlEntities(String(rawInput)) : ""),
    [rawInput],
  );
  const needsMath = useMemo(() => hasMathMarkup(decodedInput), [decodedInput]);
  const [resolved, setResolved] = useState(null);
  const rendered = useMemo(() => {
    if (!decodedInput) return { value: "", pending: false };
    if (!needsMath || katexInstance) {
      return {
        value: formatAndSanitize(
          decodedInput,
          needsMath ? katexInstance : null,
          display,
        ),
        pending: false,
      };
    }
    return {
      value: formatAndSanitize(decodedInput, null, display),
      pending: true,
    };
  }, [decodedInput, needsMath, display]);
  // A new question must never display the prior question's markup even for a
  // frame while the asynchronously imported renderer is still loading.
  const html =
    resolved?.input === decodedInput && resolved.display === display
      ? resolved.value
      : rendered.value;

  useEffect(() => {
    if (!rendered.pending) return;
    let cancelled = false;
    loadKatex()
      .then((katex) => {
        if (cancelled) return;
        setResolved({
          input: decodedInput,
          display,
          value: formatAndSanitize(decodedInput, katex, display),
        });
      })
      .catch(() => {
        // The current sanitized preview remains visible.
      });
    return () => {
      cancelled = true;
    };
  }, [decodedInput, display, rendered]);

  const hasBlockTags =
    /<(?:p|div|table|ul|ol|li|h[1-6]|blockquote)/i.test(html) ||
    html.includes('class="katex-display"');
  const hasDevanagari = /[\u0900-\u097F]/.test(String(rawInput || ""));

  if (display || hasBlockTags) {
    return (
      <div
        ref={ref}
        lang={hasDevanagari ? "hi" : undefined}
        className={`math-renderer-content ${hasDevanagari ? "font-devanagari" : ""} ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <span
      ref={ref}
      lang={hasDevanagari ? "hi" : undefined}
      className={`math-renderer-content inline ${hasDevanagari ? "font-devanagari" : ""} ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export default memo(MathRenderer);
