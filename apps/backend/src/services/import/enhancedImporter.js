/**
 * Enhanced Import Service
 *
 * Supports multiple import formats:
 * - ClassX JSON (existing)
 * - Excel/CSV (new)
 * - Custom JSON formats (new)
 *
 * Features:
 * - Progress tracking for large imports
 * - Validation with detailed error reporting
 * - Hindi question support
 * - Batch processing with configurable chunk sizes
 */

import {
  pool,
  execSavepoint,
} from "../../infrastructure/database/postgres-helpers.js";
import { mapClassXToQuestion } from "./classxImporter.js";
import {
  assertImportTargetAllowed,
  buildLintFailures,
  loadExistingQuestionsForTests,
  normalizeTargetTestId,
} from "./importGuards.js";
import { syncTestPlacementStats } from "../../modules/tests/questionPlacements.js";

export const SOURCE_NAMES = {
  classx: "classx",
  excel: "excel",
  csv: "csv",
  custom: "custom",
};

/**
 * Validate a question payload before import.
 * Returns { valid: boolean, errors: string[] }
 */
export function validateQuestion(question, index = 0) {
  const errors = [];

  if (!question.questionText && !question.question_text && !question.question) {
    errors.push(`Q${index + 1}: Missing question text`);
  }

  const options = question.options || [];
  if (options.length < 2) {
    errors.push(`Q${index + 1}: At least 2 options required`);
  }

  if (
    question.correctOption === undefined &&
    question.correct_option === undefined &&
    question.answer === undefined
  ) {
    errors.push(`Q${index + 1}: Missing correct answer`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

const MAX_SPREADSHEET_BYTES = 25 * 1024 * 1024;
const MAX_DECOMPRESSED_ZIP_BYTES = 100 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 500;
const MAX_SPREADSHEET_SHEETS = 20;
const MAX_SPREADSHEET_ROWS = 50_000;

/**
 * Inspect ZIP central directory uncompressed sizes without decompressing,
 * rejecting zip-bomb / decompression-amplification payloads.
 */
function assertSafeZipBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) return;
  // Only inspect PKZIP containers (XLSX/XLSM/ODS); legacy XLS (OLE2) is not ZIP.
  if (
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    buffer[2] !== 0x03 ||
    buffer[3] !== 0x04
  ) {
    return;
  }

  // Locate End of Central Directory (0x06054b50) scanning backwards up to 65KB+22
  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (
      buffer[i] === 0x50 &&
      buffer[i + 1] === 0x4b &&
      buffer[i + 2] === 0x05 &&
      buffer[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error("Malformed ZIP spreadsheet container");
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(
      `Spreadsheet archive exceeds maximum entry limit (${MAX_ZIP_ENTRIES})`,
    );
  }
  if (cdOffset + cdSize > buffer.length) {
    throw new Error("Malformed ZIP central directory bounds");
  }

  let offset = cdOffset;
  let totalUncompressed = 0;
  for (let i = 0; i < totalEntries; i++) {
    if (offset + 46 > cdOffset + cdSize)
      throw new Error("Truncated ZIP central directory");
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("Invalid ZIP central directory entry");
    }
    const uncompressedSize = buffer.readUInt32LE(offset + 24);
    const fileNameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MAX_DECOMPRESSED_ZIP_BYTES) {
      throw new Error(
        `Spreadsheet decompressed size exceeds ${MAX_DECOMPRESSED_ZIP_BYTES / (1024 * 1024)} MB safety limit`,
      );
    }
    offset += 46 + fileNameLen + extraLen + commentLen;
    if (offset > cdOffset + cdSize)
      throw new Error("Truncated ZIP central directory entry");
  }
}

export function safeReadWorkbook(XLSX, buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new Error("Empty spreadsheet buffer");
  }
  if (buffer.length > MAX_SPREADSHEET_BYTES) {
    throw new Error(
      `Spreadsheet exceeds ${MAX_SPREADSHEET_BYTES / (1024 * 1024)} MB limit`,
    );
  }
  assertSafeZipBuffer(buffer);
  const workbook = XLSX.read(buffer, {
    type: "buffer",
    sheetRows: MAX_SPREADSHEET_ROWS + 1,
  });
  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error("Spreadsheet contains no worksheets");
  }
  if (workbook.SheetNames.length > MAX_SPREADSHEET_SHEETS) {
    throw new Error(
      `Spreadsheet exceeds maximum worksheet limit (${MAX_SPREADSHEET_SHEETS})`,
    );
  }
  // SheetJS preserves the original extent in !fullref when sheetRows
  // limits parsing. Reject an oversized extent instead of silently importing
  // only the first 50k rows. Bound width as well: sparse malicious worksheet
  // dimensions must not drive sheet_to_json across millions of blank cells.
  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    const extent = sheet?.["!fullref"] || sheet?.["!ref"];
    if (!extent) continue;
    const range = XLSX.utils.decode_range(extent);
    if (range.e.r - range.s.r + 1 > MAX_SPREADSHEET_ROWS + 1)
      throw new Error(
        `Spreadsheet exceeds maximum row limit (${MAX_SPREADSHEET_ROWS})`,
      );
    if (range.e.c - range.s.c + 1 > MAX_CSV_COLUMNS)
      throw new Error(
        `Spreadsheet exceeds maximum column limit (${MAX_CSV_COLUMNS})`,
      );
  }
  return workbook;
}

/**
 * Parse Excel buffer into question objects.
 * Expects columns: question, option_1, option_2, option_3, option_4, answer, explanation
 */
export async function parseExcelData(buffer, _filename) {
  const xlsxMod = await import("xlsx-js-style");
  const XLSX = xlsxMod.default || xlsxMod;
  const workbook = safeReadWorkbook(XLSX, buffer);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  const data = XLSX.utils.sheet_to_json(sheet);
  if (data.length > MAX_SPREADSHEET_ROWS) {
    throw new Error(
      `Spreadsheet exceeds maximum row limit (${MAX_SPREADSHEET_ROWS})`,
    );
  }

  return data.map((row) => ({
    id: row.id || row.ID || row.external_id || row.externalQuestionId || null,
    question: String(row.question ?? row.Question ?? row.question_text ?? ""),
    option_1: row.option_1 ?? row.Option1 ?? row.option_a ?? row.A ?? "",
    option_2: row.option_2 ?? row.Option2 ?? row.option_b ?? row.B ?? "",
    option_3: row.option_3 ?? row.Option3 ?? row.option_c ?? row.C ?? "",
    option_4: row.option_4 ?? row.Option4 ?? row.option_d ?? row.D ?? "",
    answer: row.answer || row.Answer || row.correct || "",
    solution_text: String(
      row.explanation ?? row.solution ?? row.solution_text ?? "",
    ),
    difficulty: row.difficulty || row.Difficulty || "medium",
    marks: legacyPositiveMarks(row.marks ?? row.Marks),
    negative_marks: finiteNegativeMarks(
      row.negative_marks ?? row.negativeMarks,
    ),
  }));
}

const MAX_CSV_COLUMNS = 256;
const legacyPositiveMarks = (value) => {
  const number = parseFloat(value);
  return Number.isFinite(number) && number !== 0 ? number : 1;
};
const finiteNegativeMarks = (value) => {
  const number = parseFloat(value);
  return Number.isFinite(number) ? number : 0.5;
};

/**
 * Scan records rather than splitting physical lines: commas, CRLF and escaped
 * quote pairs may occur inside a quoted question or Hindi explanation. Ordinary
 * unquoted fields use slices instead of per-character string concatenation.
 * Keep the original importer convention of trimming field edges.
 */
function* scanCSVRecords(input) {
  if (typeof input !== "string") return;
  if (Buffer.byteLength(input, "utf8") > MAX_SPREADSHEET_BYTES)
    throw new Error("CSV exceeds 25 MB limit");
  const offset = input.charCodeAt(0) === 0xfeff ? 1 : 0;
  let row = [];
  let start = offset;
  let pieces = null;
  let quoted = false;
  let sawQuote = false;
  let records = 0;
  const finishField = (end) => {
    const tail = input.slice(start, end);
    const value = pieces ? (pieces.push(tail), pieces.join("")) : tail;
    row.push(value.trim());
    if (row.length > MAX_CSV_COLUMNS)
      throw new Error("CSV exceeds maximum column limit (256)");
    pieces = null;
    sawQuote = false;
  };
  for (let i = offset; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 34) {
      if (quoted && input.charCodeAt(i + 1) === 34) {
        (pieces ||= []).push(input.slice(start, i), '"');
        start = i + 2;
        i++;
      } else if (quoted) {
        (pieces ||= []).push(input.slice(start, i));
        quoted = false;
        start = i + 1;
      } else if (!sawQuote && !input.slice(start, i).trim()) {
        quoted = true;
        sawQuote = true;
        start = i + 1;
      } else {
        throw new Error("Malformed CSV quoting");
      }
    } else if (!quoted && (code === 44 || code === 10 || code === 13)) {
      finishField(i);
      if (code !== 44) {
        if (row.length > 1 || row[0] !== "") {
          if (++records > MAX_SPREADSHEET_ROWS + 1)
            throw new Error("CSV exceeds maximum row limit (50000)");
          yield row;
        }
        row = [];
        if (code === 13 && input.charCodeAt(i + 1) === 10) i++;
      }
      start = i + 1;
    } else if (!quoted && sawQuote && code !== 32 && code !== 9) {
      throw new Error("Unexpected data after quoted CSV field");
    }
  }
  if (quoted) throw new Error("Unclosed quoted CSV field");
  finishField(input.length);
  if (row.length > 1 || row[0] !== "") {
    if (++records > MAX_SPREADSHEET_ROWS + 1)
      throw new Error("CSV exceeds maximum row limit (50000)");
    yield row;
  }
}

export function parseCSVLine(line = "") {
  return scanCSVRecords(line).next().value ?? [""];
}

function* csvObjects(input, lowerHeaders = false) {
  let headers;
  for (const values of scanCSVRecords(input)) {
    if (!headers) {
      headers = lowerHeaders
        ? values.map((name) => name.toLowerCase())
        : values;
      if (
        headers.some((key) =>
          ["__proto__", "constructor", "prototype"].includes(key),
        )
      )
        throw new Error("Unsafe CSV column name");
      if (new Set(headers).size !== headers.length)
        throw new Error("Duplicate CSV column name");
      continue;
    }
    // Ignore blank physical lines but reject excess data columns instead of
    // silently discarding shifted content. Missing optional values remain "".
    if (values.length > headers.length)
      throw new Error("CSV row has more fields than header");
    const row = {};
    for (let i = 0; i < headers.length; i++) {
      const key = headers[i];
      row[key] = values[i] || "";
    }
    yield row;
  }
}

/** Parse CSV buffer into raw row objects for bulk upload. */
export function parseCSVBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length > MAX_SPREADSHEET_BYTES)
    throw new Error("Invalid or oversized CSV buffer");
  return Array.from(csvObjects(buffer.toString("utf-8")));
}

/**
 * Parse JSON buffer into raw data (for bulk upload).
 * Strips UTF-8 BOM if present.
 */
export function parseJSONBuffer(buffer) {
  try {
    let str = buffer.toString("utf-8");
    if (str.charCodeAt(0) === 0xfeff) {
      str = str.slice(1);
    }
    return JSON.parse(str.trim());
  } catch {
    return [];
  }
}

/**
 * Extract question array from arbitrary parsed JSON structures
 */
export function extractQuestionsFromParsedJSON(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.questions)) return data.questions;
  if (Array.isArray(data.sections)) {
    const rows = [];
    for (const sec of data.sections) {
      const secName = sec.name || sec.title || sec.subject || "";
      for (const q of sec.questions || []) {
        rows.push({
          ...q,
          section: q.section || secName,
          section_name: q.section_name || secName,
        });
      }
    }
    return rows;
  }
  if (Array.isArray(data.tests) && data.tests[0]) {
    return extractQuestionsFromParsedJSON(data.tests[0]);
  }
  if (Array.isArray(data.data))
    return extractQuestionsFromParsedJSON(data.data);
  if (Array.isArray(data.items))
    return extractQuestionsFromParsedJSON(data.items);

  for (const key of Object.keys(data)) {
    if (Array.isArray(data[key]) && data[key].length > 0) {
      const sample = data[key][0];
      if (
        sample &&
        typeof sample === "object" &&
        (sample.question ||
          sample.questionText ||
          sample.question_text ||
          sample.options)
      ) {
        return data[key];
      }
    }
  }
  return [];
}

/**
 * Parse spreadsheet buffer (XLSX/XLS) into raw row objects (for bulk upload).
 * Returns array of objects keyed by header names.
 */
export async function parseSpreadsheetBuffer(buffer) {
  const xlsxMod = await import("xlsx-js-style");
  const XLSX = xlsxMod.default || xlsxMod;
  const workbook = safeReadWorkbook(XLSX, buffer);
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });
  if (rows.length > MAX_SPREADSHEET_ROWS) {
    throw new Error(
      `Spreadsheet exceeds maximum row limit (${MAX_SPREADSHEET_ROWS})`,
    );
  }
  return rows;
}

/**
 * Parse CSV string into question objects.
 */
export function parseCSVData(csvString) {
  const questions = [];
  for (const row of csvObjects(csvString, true)) {
    questions.push({
      id: row.id || row.external_id || row.externalquestionid || null,
      question: row.question || row.question_text || "",
      option_1: row.option_1 || row.option_a || "",
      option_2: row.option_2 || row.option_b || "",
      option_3: row.option_3 || row.option_c || "",
      option_4: row.option_4 || row.option_d || "",
      answer: row.answer || row.correct || "",
      solution_text: row.explanation || row.solution || "",
      difficulty: row.difficulty || "medium",
      marks: legacyPositiveMarks(row.marks),
      negative_marks: finiteNegativeMarks(row.negative_marks),
    });
  }

  return questions;
}

/**
 * Detect import format from file extension or content.
 */
export function detectFormat(filename, data) {
  const ext = filename?.toLowerCase().split(".").pop();

  if (ext === "json") {
    // Check if it's ClassX format
    if (Array.isArray(data) && data[0]?.question && data[0]?.option_1) {
      return "classx";
    }
    return "custom";
  }

  if (ext === "xlsx" || ext === "xls") return "excel";
  if (ext === "csv") return "csv";

  // Try to detect from content
  if (typeof data === "string") {
    if (data.includes(",") && data.includes("\n")) return "csv";
  }

  return "custom";
}

/**
 * Normalize any format to ClassX format for import.
 */
export function normalizeToClassX(data, format) {
  switch (format) {
    case "classx":
      return Array.isArray(data) ? data : data.questions || [];
    case "excel":
    case "csv":
      return Array.isArray(data) ? data : [];
    case "custom":
      // Try to normalize custom JSON
      if (Array.isArray(data)) return data;
      if (data.questions) return data.questions;
      if (data.data) return Array.isArray(data.data) ? data.data : [];
      return [];
    default:
      return [];
  }
}

/**
 * Batch import with progress tracking.
 *
 * @param {Array} rows - Question rows
 * @param {Object} config - Import config
 * @param {Function} onProgress - Progress callback (currentIndex, total)
 * @returns {Object} Import results
 */
export async function batchImport(rows, config = {}, onProgress = null) {
  const BATCH_SIZE = config.batchSize || 100;
  const results = {
    total: rows.length,
    imported: 0,
    skipped: 0,
    failed: 0,
    duplicates: 0,
    errors: [],
    questions: [],
  };

  let client;

  try {
    const targetTestId = normalizeTargetTestId(config.testId);
    const effectiveConfig = { ...config, testId: targetTestId };
    client = await pool.connect();
    await client.query("BEGIN");
    await assertImportTargetAllowed(client, targetTestId);

    const mappedRows = rows.map((row, index) => ({
      index,
      mapped: mapClassXToQuestion(row, effectiveConfig),
    }));
    const lintFailures = buildLintFailures(
      mappedRows,
      await loadExistingQuestionsForTests(client, [targetTestId]),
    );

    for (let i = 0; i < rows.length; i += BATCH_SIZE) {
      const batchEnd = Math.min(i + BATCH_SIZE, rows.length);

      for (let globalIndex = i; globalIndex < batchEnd; globalIndex++) {
        const spName = `sp_enh_${Number(globalIndex)}`;
        await execSavepoint(client, "SAVEPOINT", spName);
        try {
          const mapped = mappedRows[globalIndex].mapped;

          if (!mapped) {
            await execSavepoint(client, "RELEASE SAVEPOINT", spName);
            results.skipped++;
            results.errors.push({
              index: globalIndex,
              message: "Invalid or missing question text",
            });
            continue;
          }

          const lintErrors = lintFailures.get(globalIndex);
          if (lintErrors) {
            await execSavepoint(client, "RELEASE SAVEPOINT", spName);
            results.skipped++;
            results.errors.push({
              index: globalIndex,
              message: `Lint failed: ${lintErrors.join("; ")}`,
            });
            continue;
          }

          // Check duplicates
          if (config.skipDuplicates !== false && mapped.externalQuestionId) {
            const existing = await client.query(
              `SELECT id FROM questions WHERE external_question_id = $1 AND imported_from = $2 LIMIT 1`,
              [mapped.externalQuestionId, config.source || "classx"],
            );
            if (existing.rows.length > 0) {
              await execSavepoint(client, "RELEASE SAVEPOINT", spName);
              results.duplicates++;
              results.skipped++;
              continue;
            }
          }

          const insertResult = await client.query(
            `INSERT INTO questions (
              question_text, options, correct_option, explanation,
              marks, negative_marks, difficulty, question_type, language,
              image_url, solution_image_url, source, imported_from,
              external_question_id, topic_id, section_id, test_id,
              is_active, status, created_at, updated_at
            ) VALUES (
              $1, $2, $3, $4,
              $5, $6, $7, $8, $9,
              $10, $11, $12, $13,
              $14, $15, $16, $17,
              false, 'draft', NOW(), NOW()
            ) RETURNING id`,
            [
              mapped.questionText,
              JSON.stringify(mapped.options),
              mapped.correctOption,
              mapped.explanation,
              mapped.marks,
              mapped.negativeMarks,
              mapped.difficulty,
              mapped.questionType,
              mapped.language,
              mapped.imageUrl,
              mapped.solutionImageUrl,
              mapped.source,
              mapped.importedFrom,
              mapped.externalQuestionId,
              mapped.topicId,
              mapped.sectionId,
              mapped.testId,
            ],
          );

          const questionId = insertResult.rows[0].id;

          // Link to test
          if (mapped.testId) {
            await client.query(
              `INSERT INTO test_questions (test_id, question_id, question_number, order_index, section_id)
               VALUES ($1, $2, $3, $3, (
                 SELECT id FROM test_sections WHERE id = $4 AND (test_id IS NULL OR test_id = $1)
               )) ON CONFLICT DO NOTHING`,
              [mapped.testId, questionId, globalIndex + 1, mapped.sectionId],
            );
          }

          await execSavepoint(client, "RELEASE SAVEPOINT", spName);
          results.imported++;
          results.questions.push({
            id: questionId,
            index: globalIndex,
            externalId: mapped.externalQuestionId,
          });
        } catch (err) {
          try {
            await execSavepoint(client, "ROLLBACK TO SAVEPOINT", spName);
          } catch {
            // ignore rollback error
          }
          results.failed++;
          results.errors.push({
            index: globalIndex,
            message: err.message,
          });
        }
      }

      // Report progress
      if (onProgress) {
        onProgress(batchEnd, rows.length);
      }
    }

    // Update test stats from active placements only: imported questions are
    // drafts, so a raw junction count would inflate a live test's totals.
    if (targetTestId && results.imported > 0) {
      await syncTestPlacementStats(client, targetTestId);
    }

    // Log import
    await client.query(
      `INSERT INTO import_logs (source, file_name, total_records, imported, skipped, failed, errors, imported_by, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        config.source || "batch",
        config.fileName || null,
        results.total,
        results.imported,
        results.skipped,
        results.failed,
        JSON.stringify(results.errors.slice(0, 100)),
        config.userId || null,
        JSON.stringify({
          testId: targetTestId,
          format: config.format,
          batchSize: BATCH_SIZE,
        }),
      ],
    );

    await client.query("COMMIT");
  } catch (err) {
    await client?.query("ROLLBACK");
    throw err;
  } finally {
    client?.release();
  }

  return results;
}

/**
 * Unified import endpoint that handles any format.
 */
export async function universalImport(fileBuffer, filename, config = {}) {
  let data;
  let format;

  if (filename.endsWith(".json")) {
    data = JSON.parse(fileBuffer.toString("utf-8"));
    format = detectFormat(filename, data);
  } else if (filename.endsWith(".xlsx") || filename.endsWith(".xls")) {
    data = await parseExcelData(fileBuffer, filename);
    format = "excel";
  } else if (filename.endsWith(".csv")) {
    data = parseCSVData(fileBuffer.toString("utf-8"));
    format = "csv";
  } else {
    throw new Error("Unsupported file format. Use JSON, Excel, or CSV.");
  }

  const rows = normalizeToClassX(data, format);

  if (rows.length === 0) {
    throw new Error("No questions found in the file");
  }

  return batchImport(
    rows,
    { ...config, source: format, format },
    config.onProgress,
  );
}
