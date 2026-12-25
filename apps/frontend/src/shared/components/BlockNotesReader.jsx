import React, { useMemo, useState } from "react";
import PropTypes from "prop-types";
import {
  AlertTriangle,
  BookOpen,
  Lightbulb,
  PlayCircle,
  Sparkles,
} from "lucide-react";
import MathRenderer from "./MathRenderer";

/**
 * Lightweight Inbuilt HTML/JSON-AST Block Notes & Books Reader (Stage 2)
 *
 * - Zero heavy editor dependencies (TipTap stays lazy in Admin Panel only)
 * - Renders canonical `kb_blocks` JSON (raw text + raw LaTeX — never stale HTML)
 * - Built-in English / Hindi toggle (`lang="hi"` shaping) + Sticky TOC
 * - Supports formula cards, trap boxes, linked PYQ embeds, callouts & video clips
 */
export default function BlockNotesReader({
  title,
  titleHi,
  blocks = [],
  defaultLanguage = "en",
  onPracticeQuestion,
  onOpenVideo,
}) {
  const [lang, setLang] = useState(defaultLanguage);

  const pickContent = (block) => {
    if (
      lang === "hi" &&
      block.contentHi &&
      Object.keys(block.contentHi).length
    ) {
      return block.contentHi;
    }
    return block.contentEn || block.content_en || block.content || {};
  };

  const headings = useMemo(
    () =>
      blocks
        .filter((b) => (b.blockType || b.block_type) === "heading")
        .map((b) => {
          const c = pickContent(b);
          return {
            uid: b.blockUid || b.block_uid,
            text: c.text || "",
            level: Number(c.level) || 2,
          };
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [blocks, lang],
  );

  const activeTitle = lang === "hi" && titleHi ? titleHi : title;

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
      lang={lang === "hi" ? "hi" : "en"}
    >
      {/* Main Reading Column */}
      <article className="lg:col-span-9 space-y-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-7 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <BookOpen className="w-5 h-5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 dark:text-white truncate">
              {activeTitle || "Study Notes"}
            </h1>
          </div>
          <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-800 text-xs font-bold">
            <button
              type="button"
              onClick={() => setLang("en")}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                lang === "en"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-300"
              }`}
            >
              EN
            </button>
            <button
              type="button"
              onClick={() => setLang("hi")}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                lang === "hi"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-600 dark:text-slate-300"
              }`}
            >
              हिन्दी
            </button>
          </div>
        </div>

        <div className="space-y-4 text-sm sm:text-[15px] leading-relaxed text-slate-800 dark:text-slate-200">
          {blocks.map((block, idx) => {
            const type = block.blockType || block.block_type || "paragraph";
            const uid = block.blockUid || block.block_uid || `block-${idx}`;
            const c = pickContent(block);

            if (type === "heading") {
              const Tag = Number(c.level) === 3 ? "h3" : "h2";
              return (
                <Tag
                  key={uid}
                  id={uid}
                  className={
                    Tag === "h2"
                      ? "scroll-mt-24 pt-2 text-lg sm:text-xl font-bold text-slate-900 dark:text-white"
                      : "scroll-mt-24 pt-1 text-base font-bold text-slate-800 dark:text-slate-100"
                  }
                >
                  <MathRenderer text={c.text || ""} />
                </Tag>
              );
            }

            if (type === "formula" || type === "formula_card") {
              return (
                <div
                  key={uid}
                  id={uid}
                  className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/35 p-4 space-y-1.5"
                >
                  {c.label && (
                    <div className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                      <Sparkles className="w-3.5 h-3.5" />
                      {c.label}
                    </div>
                  )}
                  <MathRenderer text={c.latex || c.text || ""} display />
                  {c.note && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      <MathRenderer text={c.note} />
                    </p>
                  )}
                </div>
              );
            }

            if (type === "trap_box") {
              return (
                <div
                  key={uid}
                  id={uid}
                  className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/30 p-4 space-y-1"
                >
                  <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-amber-800 dark:text-amber-300">
                    <AlertTriangle className="w-4 h-4" />
                    {c.label || "Exam Trap"}
                  </div>
                  <div className="text-xs sm:text-sm text-amber-950 dark:text-amber-100">
                    <MathRenderer text={c.text || ""} />
                  </div>
                </div>
              );
            }

            if (type === "callout") {
              return (
                <div
                  key={uid}
                  id={uid}
                  className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30 p-4 flex gap-2.5"
                >
                  <Lightbulb className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <div className="text-xs sm:text-sm text-emerald-950 dark:text-emerald-100">
                    <MathRenderer text={c.text || ""} />
                  </div>
                </div>
              );
            }

            if (type === "pyq_embed") {
              return (
                <div
                  key={uid}
                  id={uid}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-0.5">
                    <span className="inline-block text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300">
                      {c.examBadge || "Linked PYQ"}
                    </span>
                    <div className="text-xs sm:text-sm font-medium text-slate-900 dark:text-slate-100">
                      <MathRenderer text={c.prompt || c.text || ""} />
                    </div>
                  </div>
                  {c.questionId && onPracticeQuestion && (
                    <button
                      type="button"
                      onClick={() => onPracticeQuestion(c.questionId)}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer transition-colors"
                    >
                      Practice Now
                    </button>
                  )}
                </div>
              );
            }

            if (type === "video_clip") {
              return (
                <div
                  key={uid}
                  id={uid}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <PlayCircle className="w-5 h-5 text-rose-500 shrink-0" />
                    <span className="text-xs sm:text-sm font-semibold truncate">
                      {c.label || "Video Explanation"}
                      {Number(c.timestampSec) > 0
                        ? ` (${Math.floor(c.timestampSec / 60)}:${String(c.timestampSec % 60).padStart(2, "0")})`
                        : ""}
                    </span>
                  </div>
                  {c.videoId && onOpenVideo && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenVideo(c.videoId, Number(c.timestampSec) || 0)
                      }
                      className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer transition-colors"
                    >
                      Jump to Clip
                    </button>
                  )}
                </div>
              );
            }

            if (type === "list" && Array.isArray(c.items)) {
              return (
                <ul key={uid} id={uid} className="list-disc pl-5 space-y-1.5">
                  {c.items.map((item, liIdx) => (
                    <li key={liIdx}>
                      <MathRenderer text={String(item)} />
                    </li>
                  ))}
                </ul>
              );
            }

            return (
              <div key={uid} id={uid}>
                <MathRenderer text={c.text || ""} />
              </div>
            );
          })}
        </div>
      </article>

      {/* Sticky Table of Contents */}
      {headings.length > 0 && (
        <aside className="hidden lg:block lg:col-span-3 sticky top-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 shadow-xs">
          <div className="text-[11px] font-black uppercase tracking-wider text-slate-400 dark:text-slate-500 mb-2.5">
            On This Page
          </div>
          <nav className="space-y-1.5 text-xs">
            {headings.map((h) => (
              <a
                key={h.uid}
                href={`#${h.uid}`}
                className={`block truncate hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors ${
                  h.level >= 3
                    ? "pl-3 text-slate-500 dark:text-slate-400"
                    : "font-semibold text-slate-700 dark:text-slate-200"
                }`}
              >
                {h.text}
              </a>
            ))}
          </nav>
        </aside>
      )}
    </div>
  );
}

BlockNotesReader.propTypes = {
  title: PropTypes.string,
  titleHi: PropTypes.string,
  blocks: PropTypes.array,
  defaultLanguage: PropTypes.oneOf(["en", "hi"]),
  onPracticeQuestion: PropTypes.func,
  onOpenVideo: PropTypes.func,
};
