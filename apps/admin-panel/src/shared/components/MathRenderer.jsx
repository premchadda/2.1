import { memo, useEffect, useMemo, useRef, useState } from "react";
import { createBoundedTextCache } from "@trstprep/shared-config/src/boundedTextCache.js";
// `?url` emits katex.min.css as a standalone hashed asset so it stays out of
// the eager admin stylesheet until MathRenderer actually renders a formula.
import katexCssHref from "katex/dist/katex.min.css?url";
import sanitizeHtml from "../lib/sanitizeHtml";

// A render-only environment may provide a DOM without supporting sanitization.
const canRenderHtml =
  typeof window !== "undefined" &&
  sanitizeHtml("<strong>Preview</strong><script></script>") ===
    "<strong>Preview</strong>";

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
                  : "md:grid-cols-4";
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

const MAX_FORMULA_LENGTH = 2000;
const renderCache = createBoundedTextCache();
let katexPromise;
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

let katexInstance;
function loadKatex() {
  if (katexInstance) return Promise.resolve(katexInstance);
  if (!katexPromise)
    katexPromise = Promise.all([import("katex"), ensureKatexStylesheet()])
      .then(([{ default: katex }]) => {
        katexInstance = katex;
        return katex;
      })
      .catch((error) => {
        katexPromise = null;
        throw error;
      });
  return katexPromise;
}
const ESCAPED_DOLLAR_SENTINEL = "\uE000";
const KATEX_OPTIONS = {
  maxSize: 25,
  maxExpand: 100,
  strict: false,
  trust: false,
  output: "html",
};

function replaceEscapedDollars(str, replacement) {
  if (!str || typeof str !== "string") return "";
  return str.replace(/(\\*)\\\$/g, (match, slashes) =>
    slashes.length % 2 === 0 ? `${slashes}${replacement}` : match,
  );
}

function needsKatex(input) {
  const str = replaceEscapedDollars(input, ESCAPED_DOLLAR_SENTINEL);
  return /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$]+\$|\\(?:frac|sqrt|sum|int|times|pm)/.test(
    str,
  );
}

function renderPlain(input) {
  const plain = replaceEscapedDollars(input, ESCAPED_DOLLAR_SENTINEL).replace(
    /\uE000/g,
    "$",
  );
  // Text with no HTML/entity delimiters or parser-normalized characters cannot
  // create markup in this element's HTML text context. Keep canonical sanitizer
  // for every other input and all generated KaTeX markup.
  if (!/[<>&\r]/.test(plain) && !plain.includes(String.fromCharCode(0)))
    return plain;
  return sanitizeHtml(formatExplanationTables(plain));
}

function renderMath(input, katex, display) {
  const str = replaceEscapedDollars(input, ESCAPED_DOLLAR_SENTINEL);

  const hasDelimiters =
    /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$]+\$/.test(str);

  let processed = str;
  if (hasDelimiters) {
    processed = str.replace(
      /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$([^$]+)\$/g,
      (match, blockEq1, blockEq2, parenEq, inlineEq) => {
        const eq = blockEq1 || blockEq2 || parenEq || inlineEq;
        if (!eq) return match;
        if (eq.length > MAX_FORMULA_LENGTH) return match;
        // Guard currency prose like "$5 and $10" or "Cost is $5.50 or $10.25"
        if (
          !blockEq1 &&
          !blockEq2 &&
          !parenEq &&
          (/^[\d\s.,₹$+\-*/()]+$/.test(eq) ||
            /\b(?:and|or|to|per|for|is|was|are)\b/i.test(eq))
        ) {
          return match;
        }
        const restoredEq = eq.replace(/\uE000/g, () => "\\$");
        try {
          return katex.renderToString(restoredEq.trim(), {
            ...KATEX_OPTIONS,
            displayMode:
              display ||
              !!blockEq1 ||
              !!blockEq2 ||
              match.startsWith("$$") ||
              match.startsWith("\\["),
            throwOnError: false,
          });
        } catch {
          return match;
        }
      },
    );
  } else if (
    str.length <= MAX_FORMULA_LENGTH &&
    (str.includes("\\frac") ||
      str.includes("\\sqrt") ||
      str.includes("\\sum") ||
      str.includes("\\int") ||
      str.includes("\\times") ||
      str.includes("\\pm"))
  ) {
    try {
      processed = katex.renderToString(
        str.replace(/\uE000/g, () => "\\$").trim(),
        {
          ...KATEX_OPTIONS,
          displayMode: display,
          throwOnError: false,
        },
      );
    } catch {
      processed = str;
    }
  }
  processed = processed.replace(/\uE000/g, () => "$");
  const formatted = formatExplanationTables(processed);
  return sanitizeHtml(formatted);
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
  const input = rawInput ? String(rawInput).normalize("NFC") : "";
  const cacheKey = input ? `${display ? 1 : 0}:${input}` : "";
  const hasMath = needsKatex(input);
  const [resolved, setResolved] = useState(null);
  const rendered = useMemo(() => {
    if (!cacheKey || !canRenderHtml) return { value: "", pending: false };
    const cached = renderCache.get(cacheKey);
    if (cached !== undefined) return { value: cached, pending: false };
    if (!hasMath || katexInstance) {
      const value = hasMath
        ? renderMath(input, katexInstance, display)
        : renderPlain(input);
      renderCache.set(cacheKey, value);
      return { value, pending: false };
    }
    return { value: renderPlain(input), pending: true };
  }, [input, display, cacheKey, hasMath]);
  // Never display a resolved value from a previous question while its new
  // input is awaiting KaTeX. The preview was already rendered once above.
  const html = resolved?.key === cacheKey ? resolved.value : rendered.value;

  useEffect(() => {
    if (!rendered.pending) return;
    let cancelled = false;
    loadKatex()
      .then((katex) => {
        if (cancelled) return;
        const value =
          renderCache.get(cacheKey) ?? renderMath(input, katex, display);
        renderCache.set(cacheKey, value);
        setResolved({ key: cacheKey, value });
      })
      .catch(() => {
        // The current sanitized preview remains visible.
      });
    return () => {
      cancelled = true;
    };
  }, [input, display, cacheKey, rendered]);

  if (!canRenderHtml) {
    return (
      <span className={className}>
        {replaceEscapedDollars(String(rawInput), "$")}
      </span>
    );
  }

  const hasDevanagari = /[\u0900-\u097F]/.test(input);
  const hasBlockTags = /<(?:p|div|table|ul|ol|li|h[1-6]|blockquote)/i.test(
    html,
  );

  if (display || hasBlockTags) {
    return (
      <div
        ref={ref}
        lang={hasDevanagari ? "hi" : undefined}
        className={`math-rendered math-renderer-content ${className}`}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  return (
    <span
      ref={ref}
      lang={hasDevanagari ? "hi" : undefined}
      className={`math-rendered math-renderer-content inline ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

export default memo(MathRenderer);
