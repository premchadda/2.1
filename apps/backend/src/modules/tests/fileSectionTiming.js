import {
  isSectionalTiming,
  normalizeTimingPolicy,
} from "../../shared/utils/timingPolicy.js";

export function invalidTimingConfiguration() {
  return Object.assign(
    new Error(
      "Section timing is incomplete. Configure the paper's timed sections and publish a new revision.",
    ),
    { code: "TIMING_CONFIGURATION_INVALID", status: 409 },
  );
}

// A legacy file's section.duration is in seconds (the full-test importer
// converts it to minutes only for test_sections.duration). Do not guess
// missing times or infer hierarchical/grouped modules from subject labels.
export function planFileTimingSections(test, sections) {
  const raw = test.timing_config ?? test.timingConfig;
  const config = typeof raw === "string" ? JSON.parse(raw) : raw;
  const policy = normalizeTimingPolicy(config);
  if (!isSectionalTiming(policy)) return [];
  if (
    policy.mode !== "sectional" ||
    !Array.isArray(sections) ||
    !sections.length
  ) {
    throw invalidTimingConfiguration();
  }
  const names = new Set();
  const rows = sections.map((section, index) => {
    const name = typeof section.name === "string" ? section.name : "";
    const seconds = Number(
      section.timeLimit ?? section.time_limit ?? section.duration,
    );
    const level =
      section.componentLevel ??
      section.component_level ??
      section.level ??
      "section";
    if (
      !name.trim() ||
      names.has(name.trim().toLowerCase()) ||
      level !== "section" ||
      section.parentId != null ||
      section.parent_id != null ||
      section.parentName ||
      section.parentSection ||
      section.parentIndex != null ||
      !Number.isSafeInteger(seconds) ||
      seconds <= 0
    ) {
      throw invalidTimingConfiguration();
    }
    names.add(name.trim().toLowerCase());
    return {
      name,
      description: section.description ?? null,
      duration: Math.round(seconds / 60),
      time_limit: seconds,
      display_order: index + 1,
      question_count: Array.isArray(section.questions)
        ? section.questions.length
        : Number(section.questionCount) || 0,
      total_marks: Number(section.maxMarks) || 0,
      negative_marking: Number(section.negativeMarking) || 0,
      mandatory: section.mandatory !== false,
      optional: section.optional === true,
      qualifying: section.qualifying === true,
    };
  });
  const total = Number(test.duration) * 60;
  if (
    !Number.isSafeInteger(total) ||
    total <= 0 ||
    rows.reduce((sum, row) => sum + row.time_limit, 0) !== total
  ) {
    throw invalidTimingConfiguration();
  }
  return rows;
}

// Only section/timing metadata is copied; question content and keys remain in
// private file storage. The caller owns its transaction and revision lock.
export async function insertFileTimingSections(
  client,
  testId,
  categoryId,
  rows,
) {
  if (!rows.length) return [];
  const result = await client.query(
    `INSERT INTO test_sections (
       test_id, category_id, name, description, duration, time_limit, display_order,
       question_count, total_marks, negative_marking, mandatory, optional, qualifying,
       is_qualifying, component_level, is_active
     ) SELECT $1, $2, s.name, s.description, s.duration, s.time_limit, s.display_order,
       s.question_count, s.total_marks, s.negative_marking, s.mandatory, s.optional,
       s.qualifying, s.qualifying, 'section', TRUE
     FROM jsonb_to_recordset($3::jsonb) AS s(name text, description text, duration int,
       time_limit int, display_order int, question_count int, total_marks numeric,
       negative_marking numeric, mandatory boolean, optional boolean, qualifying boolean)
     RETURNING *`,
    [testId, categoryId ?? null, JSON.stringify(rows)],
  );
  if (result.rows?.length !== rows.length) throw invalidTimingConfiguration();
  return result.rows.sort((a, b) => a.display_order - b.display_order);
}
