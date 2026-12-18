import { expect, it, jest } from "@jest/globals";

jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({
    resolveAssetAccessUrl: (asset) => asset?.url ?? null,
  }),
);

const { readQuestionRelationships } =
  await import("../modules/questions/questionRelationships.service.js");

it("reports stored provenance, placement visibility, asset integrity, and anonymous delivery history", async () => {
  const db = {
    query: jest.fn(async (sql) => {
      if (sql.includes("LEFT JOIN subject_subtopics")) {
        expect(sql).toContain("c.title AS chapter_title");
        return {
          rows: [
            {
              subject_id: 2,
              subject_title: "Reasoning",
              chapter_id: 10,
              chapter_title: "Series",
              subtopic_id: 31,
            },
          ],
        };
      }
      if (sql.includes("WITH links AS")) {
        return {
          rows: [
            {
              testId: 12,
              source: "junction",
              status: "active",
              isDeliverable: true,
            },
            {
              testId: 18,
              source: "junction",
              status: "retired",
              isDeliverable: false,
            },
          ],
        };
      }
      if (sql.includes("FROM assets")) {
        return {
          rows: [
            {
              public_id_uuid: "asset-uuid",
              metadata: { version: 4, sha256: "abc" },
              url: "/assets/2",
            },
          ],
        };
      }
      if (sql.startsWith("SELECT id, asset_type")) {
        return { rows: [{ id: 3, url: "javascript:alert(1)" }] };
      }
      if (sql.includes("FROM question_versions")) {
        return { rows: [{ id: 44, versionNumber: 3, isCurrent: true }] };
      }
      if (sql.includes("FROM attempt_question_snapshots")) {
        return {
          rows: [
            {
              questionVersionId: 44,
              questionRevisionId: "rev",
              answerKeyRevisionId: "key",
            },
          ],
        };
      }
      if (sql.includes("to_regclass")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.question_variants own")) {
        return {
          rows: [
            {
              familyId: "family-1",
              id: "variant-2",
              questionId: 8,
              officialRevision: 2,
            },
            {
              familyId: "family-1",
              id: "variant-1",
              questionId: 7,
              officialRevision: 1,
            },
          ],
        };
      }
      throw new Error(`Unexpected query ${sql}`);
    }),
  };
  const result = await readQuestionRelationships(db, {
    id: 8,
    public_id_uuid: "question-uuid",
    image_asset_id: 2,
    external_question_id: "source-q",
    source_config: {
      officialPaperId: "paper-2026",
      officialQuestionId: "q-18",
      officialRevision: 2,
    },
  });
  expect(result).toMatchObject({
    questionId: 8,
    identityGraphStatus: "ready",
    occurrence: {
      officialPaperId: "paper-2026",
      officialQuestionId: "q-18",
      officialRevision: 2,
    },
    classification: {
      subject: { id: 2, title: "Reasoning" },
      chapter: { id: 10, title: "Series" },
      subtopic: { id: 31, title: null },
    },
    placements: [
      { testId: 12, isDeliverable: true },
      { testId: 18, status: "retired" },
    ],
    assets: [
      { publicId: "asset-uuid", version: 4, checksum: "abc" },
      { id: 3, url: null },
    ],
    revisions: [{ id: 44, versionNumber: 3, isCurrent: true }],
    deliveryRevisions: [{ questionVersionId: 44, questionRevisionId: "rev" }],
    families: [{ id: "family-1" }],
    variants: [
      { id: "variant-2", officialRevision: 2 },
      { id: "variant-1", officialRevision: 1 },
    ],
  });
  expect(
    db.query.mock.calls.find(([sql]) =>
      sql.includes("FROM attempt_question_snapshots"),
    )[0],
  ).not.toMatch(/attempt_id|user_id/);
});

it("keeps unaffiliated question relationships empty and skips unlinked asset lookups", async () => {
  const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  await expect(readQuestionRelationships(db, { id: 8 })).resolves.toMatchObject(
    {
      questionId: 8,
      identityGraphStatus: "not_configured",
      occurrence: null,
      classification: {
        subject: null,
        chapter: null,
        topic: null,
        subtopic: null,
      },
      placements: [],
      assets: [],
      revisions: [],
    },
  );
  expect(db.query.mock.calls.some(([sql]) => sql.includes("FROM assets"))).toBe(
    false,
  );
});

it("does not present failed identity reads as absent family connections", async () => {
  const db = {
    query: jest.fn(async (sql) => {
      if (sql.includes("to_regclass")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.question_variants own"))
        throw new Error("Identity query unavailable");
      if (sql.includes("LEFT JOIN subject_subtopics"))
        return { rows: [{ subject_id: 2, subject_title: "Reasoning" }] };
      return { rows: [] };
    }),
  };
  await expect(readQuestionRelationships(db, { id: 8 })).resolves.toMatchObject(
    {
      identityGraphStatus: "unavailable",
      families: [],
      variants: [],
      classification: { subject: { id: 2, title: "Reasoning" } },
    },
  );
});

it("labels comparable rows without exposing comparison inputs, and caps the family sample", async () => {
  const base = {
    familyId: "f",
    anchorText: "Find 5% of 20",
    relatedText: "Find 5% of 20",
    sameOptions: true,
    sameType: true,
    sameHindi: true,
  };
  const rows = [
    { ...base, id: "anchor", isAnchor: true },
    { ...base, id: "identical" },
    { ...base, id: "numeric", relatedText: "Find 8% of 25" },
    { ...base, id: "revision", sameOccurrence: true },
    { ...base, id: "image", hasAssets: true },
    ...Array.from({ length: 46 }, (_, index) => ({
      ...base,
      id: "extra-" + index,
    })),
  ];
  const db = {
    query: jest.fn(async (sql) => {
      if (sql.includes("to_regclass")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.question_variants own")) {
        expect(sql).toContain("LIMIT 51");
        return { rows };
      }
      return { rows: [] };
    }),
  };
  const result = await readQuestionRelationships(db, { id: 8 });
  expect(result.identityGraphTruncated).toBe(true);
  expect(result.variants).toHaveLength(50);
  expect(
    result.variants.slice(0, 5).map((row) => row.relationshipType),
  ).toEqual([
    "anchor",
    "content_match",
    "numeric_variant_candidate",
    "official_revision",
    "family_variant",
  ]);
  expect(result.variants[1]).not.toHaveProperty("anchorText");
  expect(result.variants[1]).not.toHaveProperty("sameOptions");
});

it("returns all unique families within the 50-row cap with the anchor family first", async () => {
  const rows = [
    {
      familyId: "family-b",
      familyTitle: "Secondary Family",
      id: "v-1",
      questionId: 2,
      isAnchor: false,
    },
    {
      familyId: "family-a",
      familyTitle: "Anchor Family",
      id: "v-2",
      questionId: 1,
      isAnchor: true,
    },
    {
      familyId: "family-b",
      familyTitle: "Secondary Family",
      id: "v-3",
      questionId: 3,
      isAnchor: false,
    },
    {
      familyId: "family-c",
      familyTitle: "Third Family",
      id: "v-4",
      questionId: 4,
      isAnchor: false,
    },
    ...Array.from({ length: 46 }, (_, index) => ({
      familyId: "family-a",
      familyTitle: "Anchor Family",
      id: `filler-${index}`,
      questionId: 100 + index,
      isAnchor: false,
    })),
    {
      familyId: "family-z",
      familyTitle: "Beyond Cap Family",
      id: "v-51",
      questionId: 999,
      isAnchor: false,
    },
  ];
  const db = {
    query: jest.fn(async (sql) => {
      if (sql.includes("to_regclass")) return { rows: [{ enabled: true }] };
      if (sql.includes("FROM public.question_variants own")) return { rows };
      return { rows: [] };
    }),
  };

  const result = await readQuestionRelationships(db, { id: 1 });
  expect(result.identityGraphTruncated).toBe(true);
  expect(result.variants).toHaveLength(50);
  expect(result.families).toEqual([
    { id: "family-a", title: "Anchor Family" },
    { id: "family-b", title: "Secondary Family" },
    { id: "family-c", title: "Third Family" },
  ]);
});
