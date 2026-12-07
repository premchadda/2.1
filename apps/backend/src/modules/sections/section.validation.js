import { SECTION_COMPONENT_LEVELS } from "../../shared/utils/sectionHierarchy.js";

const VALID_DIFFICULTIES = ["easy", "medium", "hard"];

export function validateSectionInput(body, isUpdate = false) {
  const errors = [];
  const { name, difficulty, time_limit, marks_per_question, negative_marks } =
    body;

  if (!isUpdate) {
    if (!name || !String(name).trim()) errors.push("name is required");
  } else if (name !== undefined && !String(name).trim()) {
    errors.push("name cannot be empty");
  }

  if (difficulty !== undefined && !VALID_DIFFICULTIES.includes(difficulty)) {
    errors.push(`difficulty must be one of: ${VALID_DIFFICULTIES.join(", ")}`);
  }

  if (time_limit !== undefined && time_limit !== null) {
    const tl = Number(time_limit);
    if (isNaN(tl) || tl < 0)
      errors.push("time_limit must be a non-negative number");
  }

  if (marks_per_question !== undefined && marks_per_question !== null) {
    const mpq = Number(marks_per_question);
    if (isNaN(mpq) || mpq < 0)
      errors.push("marks_per_question must be a non-negative number");
  }

  if (negative_marks !== undefined && negative_marks !== null) {
    const nm = Number(negative_marks);
    if (isNaN(nm) || nm < 0)
      errors.push("negative_marks must be a non-negative number");
    if (marks_per_question !== undefined && nm > Number(marks_per_question)) {
      errors.push("negative_marks cannot exceed marks_per_question");
    }
  }

  const componentLevel = body.component_level ?? body.componentLevel;
  if (
    componentLevel !== undefined &&
    componentLevel !== null &&
    componentLevel !== "" &&
    !SECTION_COMPONENT_LEVELS.includes(String(componentLevel))
  ) {
    errors.push(
      `component_level must be one of: ${SECTION_COMPONENT_LEVELS.join(", ")}`,
    );
  }

  return errors;
}

const WRITABLE_FIELDS = new Set([
  "name",
  "description",
  "duration",
  "passing_marks",
  "display_order",
  "marks_per_question",
  "negative_marks",
  "time_limit",
  "is_locked",
  "instructions",
  "difficulty",
  "shuffle_questions",
  "shuffle_options",
  "expected_questions",
  "total_marks",
  "exam_stage",
  "paper",
  "session",
  "section_code",
  "is_qualifying",
]);

export function normalizeStandaloneSection(body, isUpdate) {
  const normalized = {};
  const errors = [];
  for (const [key, value] of Object.entries(body ?? {})) {
    const field = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    if (!WRITABLE_FIELDS.has(field)) {
      errors.push(`Unsupported section field: ${key}`);
    } else {
      normalized[field] = value;
    }
  }
  return {
    data: normalized,
    errors: [...errors, ...validateSectionInput(normalized, isUpdate)],
  };
}
