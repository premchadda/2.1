#!/usr/bin/env node
// Compare identical checked-in hot-path implementations under Node and another
// compatible runtime. Synthetic bilingual fixtures only; no DB, network, .env
// or paid providers. Outputs per-case samples/checksums and process RSS.
// Usage: node scripts/benchmark-runtime-hotpaths.mjs [checkout-root]
//        bun scripts/benchmark-runtime-hotpaths.mjs [same-checkout-root]
import { pathToFileURL, fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  gzipSync,
  gunzipSync,
  brotliCompressSync,
  brotliDecompressSync,
  constants,
} from "node:zlib";
const root = process.argv[2] || fileURLToPath(new URL("..", import.meta.url));
const mod = (path) => import(pathToFileURL(resolve(root, path)).href);
const { scoreQuestionAnswer } = await mod(
  "apps/backend/src/shared/utils/scoreAttempt.js",
);
const { iterateChunkRanges, assertDocumentText } = await mod(
  "apps/backend/src/modules/ai/ragChunking.js",
);
const hash = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const makeAnswers = (n) =>
  Array.from({ length: n }, (_, i) => {
    const type = i % 8;
    const opts =
      type === 1
        ? {
            question: { type: "msq" },
            selectedOption: i % 3 ? [0, 2] : [0, 1],
            correctOption: [0, 2],
          }
        : type === 2
          ? {
              question: { type: "numeric" },
              selectedOption: i % 3 ? "001.250" : "-1",
              correctOption: "1.25",
            }
          : type === 3
            ? {
                question: { type: "descriptive" },
                selectedOption: "हिन्दी",
                correctOption: "हिन्दी",
              }
            : type === 4
              ? {
                  question: { type: "boolean" },
                  selectedOption: i % 3 ? "true" : "false",
                  correctOption: true,
                }
              : {
                  question: { type: "mcq" },
                  selectedOption: i % 5 ? i % 4 : -1,
                  correctOption: (i + 1) % 4,
                };
    return { ...opts, positive: i % 2 ? 1 : 2, negative: i % 2 ? 1 / 3 : 0.5 };
  });
const answers100 = makeAnswers(100),
  answers200 = makeAnswers(200);
const scoreBatch = (items, reps) => {
  let delta = 0,
    correct = 0,
    wrong = 0,
    unattempted = 0;
  for (let i = 0; i < reps; i++)
    for (const row of items) {
      const r = scoreQuestionAnswer(row);
      delta += r.delta;
      correct += r.correct;
      wrong += r.wrong;
      unattempted += r.unattempted;
    }
  return { delta, correct, wrong, unattempted };
};
const doc = Array.from(
  { length: 2200 },
  (_, i) =>
    `परीक्षा ${i} — मिश्रित प्रश्न, हिंदी गणित: x² + 2x + 1, English test 👨‍👩‍👧‍👦 e\u0301, संयुक्ताक्षर क्ष, विकल्प 1/2.\n`,
).join("");
assertDocumentText(doc);
const chunks = () => {
  const ranges = [...iterateChunkRanges(doc)];
  return {
    ranges,
    first: doc.slice(...ranges[0]),
    last: doc.slice(...ranges.at(-1)),
  };
};
const body = Buffer.from(
  JSON.stringify({
    success: true,
    data: Array.from({ length: 200 }, (_, i) => ({
      id: i + 1,
      question: `English question ${i} — हिंदी प्रश्न ${i}`,
      options: ["Option 1", "Option 2", "विकल्प 3", "विकल्प 4"],
      marks: 2,
      negativeMarks: 0.5,
      section: i % 4,
    })),
  }),
);
const g = () => gzipSync(body, { level: 4 }),
  b = () =>
    brotliCompressSync(body, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 4 },
    });
function bench(name, fn, n = 24, warmup = 5) {
  for (let i = 0; i < warmup; i++) fn();
  const times = [];
  let value;
  for (let i = 0; i < n; i++) {
    const s = performance.now();
    value = fn();
    times.push(performance.now() - s);
  }
  times.sort((a, b) => a - b);
  const percentile = (p) => times[Math.min(n - 1, Math.ceil(n * p) - 1)];
  return {
    name,
    samples: n,
    p50_ms: percentile(0.5),
    p95_ms: percentile(0.95),
    min_ms: times[0],
    max_ms: times.at(-1),
    checksum: Buffer.isBuffer(value)
      ? createHash("sha256")
          .update(
            name.startsWith("gzip")
              ? gunzipSync(value)
              : brotliDecompressSync(value),
          )
          .digest("hex")
      : hash(value),
    ...(Buffer.isBuffer(value) ? { compressed_bytes: value.length } : {}),
  };
}
const results = [
  bench("actual scoring 100Q x 100", () => scoreBatch(answers100, 100)),
  bench("actual scoring 200Q x 100", () => scoreBatch(answers200, 100)),
  bench("actual Unicode RAG chunker", chunks, 12, 2),
  bench("gzip-4 bilingual 200Q payload", g),
  bench("brotli-4 bilingual 200Q payload", b),
];
console.log(
  JSON.stringify(
    {
      runtime: process.versions.bun ? "bun" : "node",
      version: process.versions.bun ?? process.versions.node,
      icu: process.versions.icu ?? null,
      arch: process.arch,
      doc_bytes: Buffer.byteLength(doc),
      payload_bytes: body.length,
      rss_bytes: process.memoryUsage().rss,
      results,
    },
    null,
    2,
  ),
);
