import assert from "node:assert/strict";
import test from "node:test";
import * as shared from "../../packages/shared-hooks/searchUtils.js";
import * as admin from "../../apps/admin-panel/src/shared/utils/searchUtils.js";

test("default result limits, stable order, independent admin typo policy", () => {
  const items = Array.from({ length: 120 }, (_, id) => ({ id, title: "Exam" }));
  const getFields = (item) => [item.title];
  assert.deepEqual(
    shared.filterAndRank(items, "exam", getFields),
    items.slice(0, 100),
  );
  assert.deepEqual(
    admin.filterAndRank(items, "exam", getFields),
    items.slice(0, 50),
  );
  assert.deepEqual(
    admin.filterAndRank(items, "exam", getFields, { maxResults: 3 }),
    items.slice(0, 3),
  );
  assert.equal(admin.calculateFuzzyScore("exqm", "exam"), 40);
  assert.equal(shared.calculateFuzzyScore("exqm", "exam"), 0);
  assert.equal(admin.calculateFuzzyScore("abcdx", "aycdz"), 25);
  assert.equal(admin.calculateFuzzyScore("abcd", "aycz"), 0);
  assert.equal(admin.filterAndRank(items, "", getFields), items);
  assert.equal(admin.levenshteinDistance("kitten", "sitting"), 3);
  assert.equal(admin.levenshteinDistance("", "exam"), 4);
});

test("ranking normalizes accents, supports all-token fields, preserves weighted sort and highlights", () => {
  const items = [
    { fields: ["Mock exam", "Maths café"] },
    { fields: ["Maths café exam", "Mock"] },
    { fields: ["Mock exam", null, undefined, ""] },
    { fields: ["", [], " ", 0] },
  ];
  assert.deepEqual(
    admin.filterAndRank(items, "CAFE exam", (item) => item.fields),
    [items[1], items[0]],
  );
  assert.deepEqual(
    shared.filterAndRank(items, "CAFE exam", (item) => item.fields),
    [items[1], items[0]],
  );
  assert.deepEqual(admin.getHighlightedParts("Mock (Exam)", "(Exam)"), [
    { text: "Mock ", match: false },
    { text: "(Exam)", match: true },
  ]);
  assert.deepEqual(admin.getHighlightedParts("Original", ""), [
    { text: "Original", match: false },
  ]);
});

test("bounded typo matching uses exact thresholds over long near-length strings", () => {
  const q = "a".repeat(12000);
  assert.equal(admin.calculateFuzzyScore(q, "x".repeat(12000)), 0);
  assert.equal(admin.calculateFuzzyScore(q, "x" + q.slice(1)), 40);
  assert.equal(admin.calculateFuzzyScore(q, "xx" + q.slice(2)), 25);
  assert.equal(admin.calculateFuzzyScore(q, "xxx" + q.slice(3)), 0);
});
