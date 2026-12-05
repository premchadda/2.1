import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { devOutputPath } from "./lib/dev-files.cjs";

const requireBackend = createRequire(
  new URL("../apps/backend/package.json", import.meta.url),
);
const levels = ["subject_id", "chapter_id", "topic_id", "subtopic_id"];
const requiredColumns = [
  "question_id",
  ...levels.map((key) => `old_${key}`),
  ...levels.map((key) => `proposed_${key}`),
  "review_decision",
];
const decisions = new Set(["", "approved", "rejected", "deferred"]);

class ReviewError extends Error {}

const checksum = (value) => createHash("sha256").update(value).digest("hex");

// Parse quoted CSV fields, escaped quotes, and embedded line breaks.
export function parseCsv(source) {
  const text = source.replace(/^\uFEFF/, "");
  const field = /"((?:[^"]|"")*)"|([^",\r\n]*)/y;
  const records = [];
  let record = [];
  while (field.lastIndex < text.length) {
    const match = field.exec(text);
    if (!match) throw new ReviewError("Invalid CSV field");
    record.push(match[1]?.replace(/""/g, '"') ?? match[2]);
    const separator = text[field.lastIndex];
    if (separator === ",") {
      field.lastIndex++;
      if (field.lastIndex === text.length) record.push("");
      continue;
    }
    if (separator === "\r" || separator === "\n") {
      field.lastIndex +=
        separator === "\r" && text[field.lastIndex + 1] === "\n" ? 2 : 1;
    } else if (separator !== undefined) {
      throw new ReviewError(
        `Invalid CSV separator near record ${records.length + 1}`,
      );
    }
    records.push(record);
    record = [];
  }
  if (record.length) records.push(record);
  return records.filter((row) => row.length > 1 || row[0].trim() !== "");
}

export function parseId(value, field) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > 2147483647) {
    throw new ReviewError(`Invalid positive integer in ${field}`);
  }
  return Number(value);
}

export function parseTaxonomyReview(source) {
  const [header, ...records] = parseCsv(source);
  const columns = (header ?? []).map((name) => name.trim());
  if (
    new Set(columns).size !== columns.length ||
    requiredColumns.some((name) => !columns.includes(name))
  ) {
    throw new ReviewError(
      `CSV must contain unique columns including ${requiredColumns.join(", ")}`,
    );
  }

  const seen = new Set();
  const summary = {
    approved: 0,
    rejected: 0,
    deferred: 0,
    unreviewed: 0,
    unchanged: 0,
  };
  const changes = [];
  const pending = [];
  for (const [index, fields] of records.entries()) {
    const row = index + 2;
    if (fields.length !== columns.length) {
      throw new ReviewError(`Wrong number of CSV fields in record ${row}`);
    }
    const values = Object.fromEntries(
      columns.map((name, i) => [name, fields[i].trim()]),
    );
    const id = parseId(values.question_id, `question_id in record ${row}`);
    if (seen.has(id)) throw new ReviewError(`Duplicate question_id ${id}`);
    seen.add(id);

    const decision = values.review_decision.toLowerCase();
    if (!decisions.has(decision)) {
      throw new ReviewError(`Unknown review decision in record ${row}`);
    }
    summary[decision || "unreviewed"]++;
    if (!decision) {
      pending.push({
        id,
        fields,
        stratum: JSON.stringify([
          values.review_status || "pending",
          values.rule || "",
          values.confidence || "none",
          values.old_subject_id,
          values.proposed_subject_id || values.detected_subject_id || "",
        ]),
      });
    }
    if (decision !== "approved") continue;

    const before = {};
    const after = {};
    for (const level of levels) {
      const old = values[`old_${level}`];
      const proposed = values[`proposed_${level}`];
      before[level] =
        old === "" || old === "NULL"
          ? null
          : parseId(old, `old_${level} in record ${row}`);
      after[level] =
        proposed === ""
          ? before[level]
          : proposed === "NULL"
            ? null
            : parseId(proposed, `proposed_${level} in record ${row}`);
    }
    if (
      !after.subject_id ||
      (after.topic_id && !after.chapter_id) ||
      (after.subtopic_id && !after.topic_id)
    ) {
      throw new ReviewError(
        `Incomplete proposed taxonomy path for question ${id}`,
      );
    }
    if (levels.every((level) => before[level] === after[level])) {
      summary.unchanged++;
      continue;
    }
    changes.push({
      id,
      before,
      after,
      ...(values.review_notes ? { reviewNotes: values.review_notes } : {}),
      ...(values.review_batch_id ? { batchId: values.review_batch_id } : {}),
    });
  }

  return {
    fileHash: checksum(source),
    summary,
    columns,
    pending,
    changes: changes.sort((a, b) => a.id - b.id),
  };
}

export function taxonomyReviewCsv(columns, rows) {
  const csvCell = (value) => {
    const safe = /^\s*[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replace(/"/g, '""')}"`;
  };
  return (
    [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n") +
    "\r\n"
  );
}

export function sampleTaxonomyReview({ fileHash, columns, pending }, size) {
  const groups = new Map();
  for (const item of pending) {
    if (!groups.has(item.stratum)) groups.set(item.stratum, []);
    groups.get(item.stratum).push({
      ...item,
      rank: checksum(`${fileHash}:${item.id}`),
    });
  }
  const ordered = [...groups]
    .map(([stratum, items]) => ({
      rank: checksum(`${fileHash}:${stratum}`),
      items: items.sort((a, b) => b.rank.localeCompare(a.rank)),
    }))
    .sort((a, b) => a.rank.localeCompare(b.rank));

  const selected = [];
  for (let active = ordered; selected.length < size && active.length;) {
    for (const group of active) {
      if (selected.length === size) break;
      selected.push(group.items.pop());
    }
    active = active.filter(({ items }) => items.length > 0);
  }
  const csv = taxonomyReviewCsv(
    columns,
    selected.map(({ fields }) => fields),
  );
  return {
    csv,
    selected: selected.length,
    strata: new Set(selected.map(({ stratum }) => stratum)).size,
  };
}

const taxonomies = [
  ["subjects", ""],
  ["subject_chapters", ", subject_id"],
  ["subject_topics", ", chapter_id, subject_id"],
  ["subject_subtopics", ", topic_id"],
];

async function loadTaxonomy(client, changes, apply) {
  const catalogs = [];
  for (const [index, [table, parents]] of taxonomies.entries()) {
    const ids = [
      ...new Set(
        changes.map(({ after }) => after[levels[index]]).filter(Boolean),
      ),
    ];
    const { rows } = await client.query(
      `SELECT id${parents} FROM ${table}
       WHERE id = ANY($1::int[]) AND is_active = true AND is_deleted IS DISTINCT FROM true
       ORDER BY id${apply ? " FOR SHARE" : ""}`,
      [ids],
    );
    catalogs.push(new Map(rows.map((row) => [row.id, row])));
  }
  return catalogs;
}

function validTaxonomy(path, [subjects, chapters, topics, subtopics]) {
  const {
    subject_id: subject,
    chapter_id: chapter,
    topic_id: topic,
    subtopic_id: subtopic,
  } = path;
  const topicRow = topics.get(topic);
  return (
    subjects.has(subject) &&
    (!chapter || chapters.get(chapter)?.subject_id === subject) &&
    (!topic ||
      (topicRow?.chapter_id === chapter &&
        (topicRow.subject_id == null || topicRow.subject_id === subject))) &&
    (!subtopic || subtopics.get(subtopic)?.topic_id === topic)
  );
}

const writeChanges = `
  WITH reviewed AS (
    SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id int, before jsonb, after jsonb, "reviewNotes" text, "batchId" text)
  ), updated AS (
    UPDATE questions q
    SET subject_id = (r.after->>'subject_id')::int,
        chapter_id = (r.after->>'chapter_id')::int,
        topic_id = (r.after->>'topic_id')::int,
        subtopic_id = (r.after->>'subtopic_id')::int,
        updated_at = now()
    FROM reviewed r
    WHERE q.id = r.id AND q.is_active = true AND q.is_deleted IS DISTINCT FROM true
      AND q.subject_id IS NOT DISTINCT FROM (r.before->>'subject_id')::int
      AND q.chapter_id IS NOT DISTINCT FROM (r.before->>'chapter_id')::int
      AND q.topic_id IS NOT DISTINCT FROM (r.before->>'topic_id')::int
      AND q.subtopic_id IS NOT DISTINCT FROM (r.before->>'subtopic_id')::int
    RETURNING q.id
  )
  INSERT INTO audit_logs (
    user_id, action, entity_type, resource, resource_id, entity_id,
    status, request_method, request_path, description, details, old_values, new_values
  )
  SELECT $2, 'QUESTION_TAXONOMY_REVIEW_APPLIED', 'question', 'questions', updated.id::text, updated.id::text,
         'success', 'CLI', 'apply-reviewed-taxonomy', 'Applied explicitly approved taxonomy review',
         jsonb_strip_nulls(jsonb_build_object('review_sha256', $3::text, 'review_notes', reviewed."reviewNotes", 'review_batch_id', reviewed."batchId")), reviewed.before, reviewed.after
  FROM updated JOIN reviewed USING (id)`;

export async function reviewTaxonomyTransaction(
  client,
  review,
  { apply = false, reviewer } = {},
) {
  if (apply && !reviewer)
    throw new ReviewError("Applying a review requires --reviewer <admin-id>");
  await client.query(
    apply ? "BEGIN" : "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY",
  );
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '30s'");
    const { changes, fileHash } = review;
    if (apply && changes.length) {
      const admin = await client.query(
        `SELECT id FROM users WHERE id = $1 AND role = 'admin'
         AND is_active = true AND is_deleted IS DISTINCT FROM true FOR SHARE`,
        [reviewer],
      );
      if (!admin.rows.length)
        throw new ReviewError("The reviewer must be an active admin");
    }

    const problems = [];
    if (changes.length) {
      const { rows } = await client.query(
        `SELECT id, subject_id, chapter_id, topic_id, subtopic_id
         FROM questions WHERE id = ANY($1::int[])
           AND is_active = true AND is_deleted IS DISTINCT FROM true
         ORDER BY id${apply ? " FOR UPDATE" : ""}`,
        [changes.map(({ id }) => id)],
      );
      const questions = new Map(rows.map((row) => [row.id, row]));
      const catalogs = await loadTaxonomy(client, changes, apply);
      for (const { id, before, after } of changes) {
        const current = questions.get(id);
        if (!current) problems.push({ id, reason: "inactive-or-missing" });
        else if (levels.some((level) => current[level] !== before[level])) {
          problems.push({ id, reason: "stale-taxonomy" });
        } else if (!validTaxonomy(after, catalogs)) {
          problems.push({ id, reason: "invalid-ancestry-or-inactive-path" });
        }
      }
    }
    if (problems.length || !apply || !changes.length) {
      await client.query("ROLLBACK");
      return { checked: changes.length, applied: 0, problems };
    }

    const result = await client.query(writeChanges, [
      JSON.stringify(changes),
      reviewer,
      fileHash,
    ]);
    if (result.rowCount !== changes.length) {
      throw new ReviewError(
        "The taxonomy compare-and-set or audit row count changed. No updates were committed.",
      );
    }
    await client.query("COMMIT");
    return { checked: changes.length, applied: result.rowCount, problems };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    options: {
      check: { type: "boolean" },
      apply: { type: "boolean" },
      reviewer: { type: "string" },
      "sample-size": { type: "string" },
    },
    allowPositionals: true,
  });
  const sampling = values["sample-size"] !== undefined;
  if (
    positionals.length !== 1 ||
    [values.check, values.apply, sampling].filter(Boolean).length > 1 ||
    (values.reviewer && !values.apply)
  ) {
    throw new ReviewError(
      "Usage: node scripts/apply-reviewed-taxonomy.mjs <review.csv> [--sample-size <rows> | --check | --apply --reviewer <admin-id>]",
    );
  }
  const reviewer = values.apply
    ? parseId(values.reviewer ?? "", "--reviewer")
    : undefined;
  const review = parseTaxonomyReview(await readFile(positionals[0], "utf8"));
  const summary = {
    ...review.summary,
    changed: review.changes.length,
    fileHash: review.fileHash,
  };
  if (sampling) {
    const size = parseId(values["sample-size"], "--sample-size");
    const { csv, selected, strata } = sampleTaxonomyReview(review, size);
    if (!selected) throw new ReviewError("There are no pending rows to sample");
    const output = devOutputPath(
      "taxonomy-review",
      `sample-${review.fileHash.slice(0, 12)}-${size}.csv`,
    );
    try {
      await writeFile(output, csv, { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST")
        throw new ReviewError("That review sample already exists");
      throw error;
    }
    console.log(
      JSON.stringify({ mode: "sample", selected, strata, output }, null, 2),
    );
    return;
  }
  if ((!values.check && !values.apply) || !review.changes.length) {
    console.log(
      JSON.stringify({ mode: "offline", ...summary, applied: 0 }, null, 2),
    );
    return;
  }

  requireBackend("dotenv").config({
    path: fileURLToPath(new URL("../apps/backend/.env", import.meta.url)),
    quiet: true,
  });
  const connectionString = values.apply
    ? process.env.DATABASE_URL
    : process.env.DATABASE_READ_URL || process.env.DATABASE_URL;
  if (!connectionString)
    throw new ReviewError("No PostgreSQL connection is configured");
  const { Client } = requireBackend("pg");
  const stricterTls = process.env.PG_SSL_REJECT_UNAUTHORIZED;
  const client = new Client({
    connectionString,
    ssl: {
      rejectUnauthorized:
        stricterTls === "true" ||
        (stricterTls !== "false" && process.env.NODE_ENV === "production"),
    },
    connectionTimeoutMillis: 10000,
    query_timeout: 35000,
  });
  try {
    await client.connect();
    const result = await reviewTaxonomyTransaction(client, review, {
      apply: values.apply,
      reviewer,
    });
    console.log(
      JSON.stringify(
        { mode: values.apply ? "apply" : "check", ...summary, ...result },
        null,
        2,
      ),
    );
    if (result.problems.length) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    const message =
      error instanceof ReviewError
        ? error.message
        : `Taxonomy review failed (${error.code || error.name})`;
    console.error(message);
    process.exitCode = 1;
  });
}
