// Curriculum identities are not the same as exam sections or grouping labels.
// Keep historical rows available to direct links and existing test sections.
const NON_CURRICULUM_SLUGS = new Set([
  "general-awareness",
  "general-knowledge",
  "ga",
  "gk",
  "gs",
  "general-studies",
  "general-science",
  "specialized-papers",
  "logical-reasoning",
]);

const ALIASES = new Map([
  ["mathematics", "quantitative-aptitude"],
  ["math", "quantitative-aptitude"],
  ["maths", "quantitative-aptitude"],
  ["quant", "quantitative-aptitude"],
  ["reasoning", "general-intelligence-and-reasoning"],
  ["general-intelligence", "general-intelligence-and-reasoning"],
  ["logical-reasoning", "general-intelligence-and-reasoning"],
  ["english", "english-language"],
  ["english-comprehension", "english-language"],
]);

function subjectKey(value) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[\s_]+/g, "-");
}

export function isCurriculumSubject(row) {
  return !NON_CURRICULUM_SLUGS.has(
    subjectKey(row.slug || row.name || row.title),
  );
}

export function studyListingSources(subjects, materials) {
  const hiddenIds = new Set(
    subjects
      .filter((s) => !isCurriculumSubject(s))
      .map((s) => String(s.id ?? s._id)),
  );
  return {
    subjects: subjects.filter(isCurriculumSubject),
    materials: materials.filter(
      (sm) => !hiddenIds.has(String(sm.subjectId ?? sm.subject_id)),
    ),
  };
}

export async function resolveImportedSubject(
  input,
  { strict, section, find, create, findById },
) {
  if (input == null || input === "") return null;
  let key = subjectKey(input);
  if (/^\d+$/.test(key)) {
    const row = await findById(Number(key));
    if (!row) return null;
    const slug = subjectKey(row.slug || row.name);
    if (!ALIASES.has(slug)) return isCurriculumSubject(row) ? row.id : null;
    key = slug;
  }
  key = ALIASES.get(key) || key;
  if (!key || NON_CURRICULUM_SLUGS.has(key)) return null;
  return strict || section ? find(key) : create(key);
}
