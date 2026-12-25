import { safeNumber } from "./common.js";

// Unicode letter/number/mark tokens preserve Hindi matras and compound
// identifiers (topic_1 != topic_10). Phrases match complete neighboring tokens,
// not an accidental substring inside a word.
const normalizeTokens = (value) => {
  const text = String(value ?? "").toLowerCase();
  // Route common ASCII metadata through a cheap character class; Unicode
  // normalization is only necessary for non-ASCII catalog fields.
  return (
    /[^ -~]/.test(text)
      ? text.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}_]+/gu, " ")
      : text.replace(/[^a-z0-9_]+/g, " ")
  ).trim();
};
const needle = (value) => {
  const phrase = normalizeTokens(value);
  return phrase ? " " + phrase + " " : null;
};

export const prepareWeakTopics = (weakTopics) =>
  weakTopics.map((row) => ({
    row,
    topic: needle(row.topic),
    subject: needle(row.subject),
    boost: Math.max(0, (100 - safeNumber(row.accuracy)) / 50),
  }));

// Normalize the complete document once, not every field or every weak topic.
const padded = (...fields) => " " + normalizeTokens(fields.join(" ")) + " ";
const matches = (haystack, term) => Boolean(term) && haystack.includes(term);

export function scoreTestForTopics(test, preparedTopics) {
  const searchable = padded(
    test.title,
    test.category,
    test.subCategory,
    ...(Array.isArray(test.tags) ? test.tags : []),
  );
  const matchedTopics = [];
  let score = 0;
  for (const { row, topic, subject, boost } of preparedTopics) {
    // Match relevance and existing boost summation order unchanged when a
    // genuine match exists. No match is now zero, enabling the documented
    // newest-test fallback instead of bogus relevance from weakness alone.
    const topicMatched = matches(searchable, topic);
    const subjectMatched = matches(searchable, subject);
    if (topicMatched) score += 3;
    if (subjectMatched) score += 2;
    score += boost;
    if (topicMatched || subjectMatched) {
      matchedTopics.push({
        topic: row.topic,
        subject: row.subject,
        accuracy: safeNumber(row.accuracy),
        attempts: safeNumber(row.attempts),
      });
    }
  }
  return { score: matchedTopics.length ? score : 0, matchedTopics };
}

export function firstMatchingWeakTopic(topicName, preparedTopics) {
  const searchable = padded(topicName);
  return preparedTopics.find(
    ({ topic, subject }) =>
      matches(searchable, topic) || matches(searchable, subject),
  )?.row;
}
