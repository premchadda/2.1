/**
 * SSC CPO paper verification harness (Phase 10, Item 8).
 *
 * Usage:
 *   node scripts/verify-ssc-cpo-paper.mjs --fixture   # synthetic 200q/12-passage structural fixture
 *   node scripts/verify-ssc-cpo-paper.mjs <file.html> # the real supplied Aimers Qila HTML
 *
 * Pipeline proved: parse -> convert to import JSON -> preflight ->
 * identity generation -> dry-run importFullTest (BEGIN...ROLLBACK, no writes
 * persist). Attempt/result/review/practice/reattempt paths are covered by the
 * automated suites (snapshot pinning, PassagePanel/QuestionViewer rendering).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// Load backend env before importing importer modules (real pool, dry-run only).
const dotenv = await import("dotenv");
dotenv.config({ path: path.join(root, "apps/backend/.env") });

const importer = await import(
  pathToFileURL(
    path.join(root, "apps/backend/src/services/import/fullTestImporter.js"),
  ).href
);
const { preflightFullTestImport, importFullTest, buildImportedQuestionIdentity } =
  importer;

// ── Aimers-style extraction ────────────────────────────────────────────────
function extractJsonArray(text, marker) {
  const idx = text.indexOf(marker);
  if (idx < 0) return null;
  const start = text.indexOf("[", idx);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function extractJsonObject(text, marker) {
  const idx = text.indexOf(marker);
  if (idx < 0) return null;
  const start = text.indexOf("{", idx);
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === "\\") esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseAimersHtml(html) {
  const questions =
    extractJsonArray(html, "QUESTIONS") ||
    extractJsonArray(html, "questions") ||
    extractJsonArray(html, "paperData") ||
    extractJsonArray(html, "DATA");
  if (!Array.isArray(questions) || !questions.length) {
    throw new Error(
      "Could not locate embedded questions array (looked for QUESTIONS/questions/paperData/DATA).",
    );
  }
  const passagesRaw =
    extractJsonObject(html, "PASSAGES") || extractJsonArray(html, "PASSAGES");
  const passages = new Map();
  const addPassage = (key, p) => {
    if (key == null || !p) return;
    const content = p.content || p.text || p.passage || "";
    if (content) {
      passages.set(String(key), {
        id: String(key),
        title: p.title || null,
        content,
        contentHi: p.contentHi || p.content_hi || p.hi || null,
      });
    }
  };
  if (Array.isArray(passagesRaw)) {
    passagesRaw.forEach((p, i) => addPassage(p.id ?? p.key ?? i + 1, p));
  } else if (passagesRaw && typeof passagesRaw === "object") {
    Object.entries(passagesRaw).forEach(([k, p]) => addPassage(p?.id ?? k, p));
  }
  return { questions, passages };
}

export function convertAimersToImport({ questions, passages }) {
  const passageList = [...passages.values()];
  const byKey = new Map(passageList.map((p) => [String(p.id), p]));
  const sections = [];
  questions.forEach((q, idx) => {
    const sectionIndex = Math.floor(idx / 50);
    while (sections.length <= sectionIndex) {
      sections.push({
        name: `Part ${String.fromCharCode(65 + sections.length)}`,
        questions: [],
      });
    }
    const answerIndex =
      typeof q.a === "string" && /^[A-D]$/i.test(q.a.trim())
        ? q.a.trim().toUpperCase().charCodeAt(0) - 65
        : q.a;
    let passageKey = null;
    if (q.p != null && typeof q.p === "object") {
      const key = q.p.id ?? q.p.key ?? `inline-${idx}`;
      if (!byKey.has(String(key)) && (q.p.content || q.p.text)) {
        const entry = {
          id: String(key),
          title: q.p.title || null,
          content: q.p.content || q.p.text,
          contentHi: q.p.contentHi || q.p.hi || null,
        };
        byKey.set(String(key), entry);
        passageList.push(entry);
      }
      passageKey = String(key);
    } else if (q.p != null) {
      passageKey = String(q.p);
      if (!byKey.has(passageKey)) {
        const entry = {
          id: passageKey,
          title: null,
          content: `Shared passage ${passageKey}`,
          contentHi: null,
        };
        byKey.set(passageKey, entry);
        passageList.push(entry);
      }
    }
    sections[sectionIndex].questions.push({
      id: q.n ?? idx + 1,
      directions: q.d || null,
      questionText: q.q || "",
      options: Array.isArray(q.o) ? q.o : [],
      correctAnswer: answerIndex,
      explanation: q.en || "",
      explanationHi: q.hi || null,
      ...(passageKey ? { passageKey } : {}),
      ...(q.note_en || q.note_hi
        ? { source: { answerKeyNotes: { en: q.note_en || null, hi: q.note_hi || null } } }
        : {}),
    });
  });
  return {
    title: "SSC CPO Tier-II Mock (Aimers Qila verification)",
    totalMarks: 200,
    duration: 120,
    timingConfig: { mode: "part", navigationMode: "free" },
    passages: passageList,
    sections,
  };
}

// ── Synthetic fixture (audit-documented shape: 200q, 4 parts, 12 passages) ──
export function buildFixtureHtml() {
  const passages = Array.from({ length: 12 }, (_, i) => ({
    id: `P${i + 1}`,
    title: `Passage ${i + 1}`,
    content: `Shared reading passage ${i + 1} for comprehension questions.`,
  }));
  const passageByIndex = new Map();
  // 45 comprehension (Parts A-C: 15 each) + 15 cloze (Part D) = 60 linked.
  const linked = new Set();
  for (let part = 0; part < 3; part++) {
    for (let k = 0; k < 15; k++) linked.add(part * 50 + 35 + k);
  }
  for (let k = 0; k < 15; k++) linked.add(150 + 35 + k);
  const linkedOrdered = [...linked].sort((a, b) => a - b);
  const questions = Array.from({ length: 200 }, (_, i) => {
    const isLinked = linked.has(i);
    const linkedIndex = isLinked ? linkedOrdered.indexOf(i) : -1;
    const passageNo = isLinked ? Math.floor(linkedIndex / 5) + 1 : null;
    return {
      n: i + 1,
      d: i % 10 === 0 ? "Choose the correct option." : "",
      q: `Fixture question ${i + 1}?`,
      o: ["Alpha", "Beta", "Gamma", "Delta"],
      a: ["A", "B", "C", "D"][i % 4],
      en: `Explanation ${i + 1}`,
      hi: `व्याख्या ${i + 1}`,
      p: isLinked ? `P${Math.min(passageNo, 12)}` : null,
    };
  });
  return (
    "<html><script>const PASSAGES = " +
    JSON.stringify(passages) +
    ";</script><script>const QUESTIONS = " +
    JSON.stringify(questions) +
    ";</script></html>"
  );
}

// ── Verification ────────────────────────────────────────────────────────────
async function main() {
  const arg = process.argv[2];
  const fixture = !arg || arg === "--fixture";
  const html = fixture
    ? buildFixtureHtml()
    : fs.readFileSync(path.resolve(arg), "utf8");
  console.log(fixture ? "MODE: synthetic fixture" : `MODE: file ${path.resolve(arg)}`);

  const parsed = parseAimersHtml(html);
  const converted = convertAimersToImport(parsed);
  const allQuestions = converted.sections.flatMap((s) => s.questions);
  const optionCount = allQuestions.reduce(
    (sum, q) => sum + (q.options?.length || 0),
    0,
  );
  const linkedCount = allQuestions.filter((q) => q.passageKey).length;
  console.log(
    `PARSED questions=${allQuestions.length} options=${optionCount} passages=${converted.passages.length} passageLinked=${linkedCount} sections=${converted.sections.length}`,
  );

  const errors = preflightFullTestImport(converted);
  console.log(`PREFLIGHT errors=${errors.length}`);
  for (const e of errors.slice(0, 10)) console.log("  ", e.path, e.message);

  // Identity generation across the whole paper.
  const seen = new Set();
  let identityOk = true;
  for (const q of allQuestions) {
    const { optionIds, correctOptionIds } = buildImportedQuestionIdentity(
      q,
      {},
      q.correctAnswer,
    );
    if (
      optionIds.length !== q.options.length ||
      correctOptionIds.length !== 1 ||
      optionIds.some((id) => seen.has(id))
    ) {
      identityOk = false;
      break;
    }
    optionIds.forEach((id) => seen.add(id));
  }
  console.log(`IDENTITIES unique=${seen.size} ok=${identityOk}`);

  const dry = await importFullTest(converted, {
    dryRun: true,
    skipDuplicates: false,
    storageMode: "database",
  });
  console.log(
    `DRYRUN questionsCreated=${dry.questionsCreated} sectionsCreated=${dry.sectionsCreated} passagesCreated=${dry.passagesCreated ?? 0} skipped=${dry.questionsSkipped} errors=${dry.errors.length}`,
  );
  for (const e of dry.errors.slice(0, 5)) {
    console.log("  ERR", e.message || JSON.stringify(e));
  }

  const pass =
    errors.length === 0 &&
    identityOk &&
    dry.questionsCreated === allQuestions.length &&
    (dry.errors?.length || 0) === 0;
  console.log(pass ? "VERDICT: PASS" : "VERDICT: FAIL");
  process.exitCode = pass ? 0 : 1;
}

main().catch((err) => {
  console.error("VERDICT: FAIL —", err.message);
  process.exitCode = 1;
});
