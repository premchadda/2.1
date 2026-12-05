import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import {
  parseCsv,
  parseId,
  parseTaxonomyReview,
  taxonomyReviewCsv,
} from "./apply-reviewed-taxonomy.mjs";
import { devOutputPath } from "./lib/dev-files.cjs";

const batchColumn = "review_batch_id";
const decisions = new Set(["review_decision", "review_notes"]);
const proposal = ["subject", "chapter", "topic", "subtopic"].map(
  (level) => `proposed_${level}_id`,
);

export function planTaxonomyBatches(review, size) {
  if (!Number.isSafeInteger(size) || size < 1 || size > 1000)
    throw new Error("Batch size must be from 1 to 1000");
  if (review.columns.includes(batchColumn))
    throw new Error("Use the original queue to plan batches");
  const notes = review.columns.includes("review_notes");
  const columns = [
    ...review.columns,
    ...(notes ? [] : ["review_notes"]),
    batchColumn,
  ];
  const groups = new Map();
  const batches = [];
  for (const item of review.pending) {
    if (!groups.has(item.stratum)) groups.set(item.stratum, []);
    groups.get(item.stratum).push(item);
  }
  const grouped = [...groups.keys()]
    .sort()
    .flatMap((key) => groups.get(key).sort((a, b) => a.id - b.id));
  for (let start = 0; start < grouped.length; start += size) {
    const selected = grouped.slice(start, start + size);
    const number = batches.length + 1;
    const id = `v1-${review.fileHash}-${size}-${number}`;
    const strata = new Map();
    for (const { stratum } of selected) {
      if (!strata.has(stratum)) {
        const [status, rule, confidence, fromSubject, toSubject] =
          JSON.parse(stratum);
        strata.set(stratum, {
          status,
          rule,
          confidence,
          fromSubject,
          toSubject,
          count: 0,
        });
      }
      strata.get(stratum).count++;
    }
    batches.push({
      number,
      id,
      strata: [...strata.values()],
      count: selected.length,
      columns,
      records: selected.map(({ fields }) => [
        ...fields,
        ...(notes ? [] : [""]),
        id,
      ]),
    });
  }
  return batches;
}

export function validateTaxonomyBatch(
  batch,
  reviewedCsv,
  reviewer,
  databaseCheck,
) {
  const reviewerId = parseId(String(reviewer ?? ""), "--reviewer");
  const review = parseTaxonomyReview(reviewedCsv);
  const [headers, ...records] = parseCsv(reviewedCsv);
  const actualColumns = headers.map((column) => column.trim());
  if (
    records.length !== batch.count ||
    actualColumns.length !== batch.columns.length ||
    batch.columns.some((column) => !actualColumns.includes(column))
  ) {
    throw new Error(
      "Reviewed file must keep the batch columns and question membership",
    );
  }
  const [columns, ...originalRows] = parseCsv(
    taxonomyReviewCsv(batch.columns, batch.records),
  );
  const toRecord = (names, row) =>
    Object.fromEntries(names.map((name, index) => [name, row[index]]));
  const originals = new Map(
    originalRows.map((row) => {
      const record = toRecord(columns, row);
      return [record.question_id, record];
    }),
  );
  let corrected = 0;
  for (const fields of records) {
    const record = toRecord(actualColumns, fields);
    const original = originals.get(record.question_id);
    if (
      !original ||
      columns.some(
        (name) =>
          !decisions.has(name) &&
          !proposal.includes(name) &&
          record[name] !== original[name],
      )
    ) {
      throw new Error(
        "A reviewed row changed batch membership, previous IDs, or source evidence",
      );
    }
    const decision = record.review_decision.trim().toLowerCase();
    if (decision && !record.review_notes.trim())
      throw new Error(
        `Review decision requires notes for question ${record.question_id}`,
      );
    const editedProposal = proposal.some(
      (field) => record[field].trim() !== original[field].trim(),
    );
    if (editedProposal && decision !== "approved")
      throw new Error(
        `Proposed IDs can only change on approved rows (${record.question_id})`,
      );
    if (editedProposal) corrected++;
  }
  let databaseValidation = { status: "pending" };
  if (databaseCheck !== undefined) {
    if (
      databaseCheck?.mode !== "check" ||
      databaseCheck.fileHash !== review.fileHash ||
      databaseCheck.applied !== 0 ||
      databaseCheck.checked !== review.changes.length ||
      !Array.isArray(databaseCheck.problems)
    ) {
      throw new Error(
        "Database check evidence must come from --check on this reviewed CSV",
      );
    }
    const changes = new Set(review.changes.map(({ id }) => id));
    const flagged = new Set();
    const knownProblems = new Set([
      "inactive-or-missing",
      "stale-taxonomy",
      "invalid-ancestry-or-inactive-path",
    ]);
    for (const item of databaseCheck.problems) {
      if (
        !changes.has(item?.id) ||
        flagged.has(item.id) ||
        !knownProblems.has(item.reason)
      )
        throw new Error(
          "Unexpected question or reason in database check evidence",
        );
      flagged.add(item.id);
    }
    databaseValidation = {
      status: flagged.size ? "changes-required" : "passed",
      checked: databaseCheck.checked,
      stale: databaseCheck.problems.filter(
        ({ reason }) => reason === "stale-taxonomy",
      ).length,
      problems: databaseCheck.problems,
    };
  }
  const { approved, rejected, deferred, unreviewed, unchanged } =
    review.summary;
  const verdicts = approved + rejected + deferred;
  return {
    batchId: batch.id,
    reviewerId,
    reviewFileHash: review.fileHash,
    summary: { approved, rejected, deferred, unreviewed, unchanged, corrected },
    approvalRate: approved + rejected ? approved / (approved + rejected) : null,
    correctionRate: approved ? corrected / approved : null,
    status: verdicts === batch.count ? "reviewed" : "in-progress",
    databaseValidation,
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      "batch-size": { type: "string", default: "100" },
      batch: { type: "string" },
      reviewed: { type: "string" },
      reviewer: { type: "string" },
      "database-check": { type: "string" },
    },
    allowPositionals: true,
  });
  if (
    positionals.length !== 1 ||
    (values.reviewed && (!values.batch || !values.reviewer)) ||
    (!values.reviewed && (values.reviewer || values["database-check"]))
  ) {
    throw new Error(
      "Usage: node scripts/review-taxonomy-batch.mjs <original.csv> [--batch-size <rows>] [--batch <number> [--reviewed <csv> --reviewer <id> [--database-check <json>]]]",
    );
  }
  const review = parseTaxonomyReview(await readFile(positionals[0], "utf8"));
  const size = parseId(values["batch-size"], "--batch-size");
  const batches = planTaxonomyBatches(review, size);
  if (!values.batch) {
    const summaries = batches.map(
      ({ columns, records, ...summary }) => summary,
    );
    console.log(
      JSON.stringify(
        {
          queueHash: review.fileHash,
          pending: review.pending.length,
          batchSize: size,
          batches: summaries,
        },
        null,
        2,
      ),
    );
    return;
  }
  const batch = batches[parseId(values.batch, "--batch") - 1];
  if (!batch) throw new Error("Batch is outside this queue plan");
  if (values.reviewed) {
    const check = values["database-check"]
      ? JSON.parse(
          (await readFile(values["database-check"], "utf8")).replace(
            /^\uFEFF/,
            "",
          ),
        )
      : undefined;
    const result = validateTaxonomyBatch(
      batch,
      await readFile(values.reviewed, "utf8"),
      values.reviewer,
      check,
    );
    console.log(JSON.stringify(result, null, 2));
    if (result.databaseValidation.status === "changes-required")
      process.exitCode = 1;
    return;
  }
  const output = devOutputPath("taxonomy-review", `batch-${batch.id}.csv`);
  await writeFile(output, taxonomyReviewCsv(batch.columns, batch.records), {
    flag: "wx",
  });
  console.log(
    JSON.stringify({ batchId: batch.id, rows: batch.count, output }, null, 2),
  );
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(
      error.code ? `Taxonomy batch failed (${error.code})` : error.message,
    );
    process.exitCode = 1;
  });
}
