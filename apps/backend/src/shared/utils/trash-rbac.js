/**
 * Trash / recycle-bin RBAC catalogue.
 *
 * The recycle bin spans many heterogeneous tables. Each table is owned by a
 * canonical admin resource elsewhere in the API (tests, content, monetization,
 * communications, ...), so restore/purge must require that resource's
 * permission instead of a single coarse permission for the whole bin.
 *
 * This module is the single source of truth shared by:
 *   - the route-level checks in api/routes/admin-recycle-bin.js
 *   - the global admin RBAC gate in middleware/admin-permission.middleware.js
 */

// Static whitelist mapping logical/alias table keys to physical PostgreSQL
// table names. Never interpolate unmapped req.query.table values into SQL.
export const TRASH_TABLE_MAP = Object.freeze({
  // Core & legacy keys
  tests: "tests",
  questions: "questions",
  test_series: "test_series",
  subjects: "subjects",
  topics: "subject_topics",
  subject_topics: "subject_topics",
  chapters: "subject_chapters",
  subject_chapters: "subject_chapters",
  units: "subject_units",
  subject_units: "subject_units",
  subtopics: "subject_subtopics",
  subject_subtopics: "subject_subtopics",
  parts: "subject_parts",
  subject_parts: "subject_parts",
  study_materials: "study_materials",
  subject_videos: "subject_videos",
  subject_pdfs: "subject_pdfs",
  topic_tests: "topic_tests",
  banners: "banners",
  faqs: "faqs",
  coupons: "coupons",
  notifications: "notifications",
  email_templates: "email_templates",
  tag_configs: "tag_configs",
  // Group 3/4/5 tables
  exam_categories: "exam_categories",
  exams: "exams",
  exam_seasons: "exam_seasons",
  stages: "stages",
  test_categories: "test_categories",
  test_sections: "test_sections",
  blogs: "blogs",
  current_affairs: "current_affairs",
  ca_quizzes: "ca_quizzes",
  passages: "passages",
  quizzes: "quizzes",
});

// Ordered child-first so purgeAllTrash removes dependent rows before parents.
export const TRASH_LIST_TABLES = Object.freeze([
  "ca_quizzes",
  "topic_tests",
  "subject_pdfs",
  "subject_videos",
  "subject_subtopics",
  "subject_topics",
  "subject_chapters",
  "subject_units",
  "subject_parts",
  "questions",
  "passages",
  "quizzes",
  "test_sections",
  "tests",
  "test_categories",
  "test_series",
  "stages",
  "exam_seasons",
  "exams",
  "exam_categories",
  "subjects",
  "study_materials",
  "blogs",
  "current_affairs",
  "banners",
  "faqs",
  "coupons",
  "notifications",
  "email_templates",
  "tag_configs",
]);

const TRASH_LIST_TABLE_SET = new Set(TRASH_LIST_TABLES);

// Canonical RBAC resource that owns each trashable table.
export const TRASH_TABLE_RBAC_RESOURCE = Object.freeze({
  tests: "tests",
  questions: "tests",
  test_series: "tests",
  test_sections: "tests",
  test_categories: "tests",
  quizzes: "tests",
  passages: "tests",
  tag_configs: "tests",
  exam_categories: "tests",
  exams: "tests",
  exam_seasons: "tests",
  stages: "tests",
  coupons: "monetization",
  banners: "communications",
  faqs: "communications",
  notifications: "communications",
  email_templates: "communications",
  subjects: "content",
  subject_topics: "content",
  subject_chapters: "content",
  subject_units: "content",
  subject_subtopics: "content",
  subject_parts: "content",
  study_materials: "content",
  subject_videos: "content",
  subject_pdfs: "content",
  topic_tests: "content",
  blogs: "content",
  current_affairs: "content",
  ca_quizzes: "content",
});

export const TRASH_ACTION_ALIASES = Object.freeze({
  view: ["view", "read", "manage"],
  edit: ["edit", "write", "update", "manage"],
  delete: ["delete", "manage"],
});

export const resolveTrashTable = (rawTable) => {
  if (typeof rawTable !== "string") return null;
  const physical = TRASH_TABLE_MAP[rawTable.trim()];
  if (!physical || !TRASH_LIST_TABLE_SET.has(physical)) return null;
  return physical;
};

export const trashResourceForTable = (physicalTable) =>
  TRASH_TABLE_RBAC_RESOURCE[physicalTable] || "content";

export const hasTrashTablePermission = (permissions, physicalTable, action) => {
  const perms = Array.isArray(permissions) ? permissions : [];
  if (perms.includes("*") || perms.includes("*:*")) return true;
  const resource = trashResourceForTable(physicalTable);
  if (perms.includes(`${resource}:*`)) return true;
  const aliases = TRASH_ACTION_ALIASES[action] || [action];
  return aliases.some((act) => perms.includes(`${resource}:${act}`));
};

// True when the principal may act on at least one trashable table. Used for
// the aggregate list / empty-trash operations, which the route then scopes to
// the tables the caller can actually see or purge.
export const hasAnyTrashPermission = (permissions, action) =>
  TRASH_LIST_TABLES.some((table) =>
    hasTrashTablePermission(permissions, table, action),
  );
