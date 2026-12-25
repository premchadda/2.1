import { describe, expect, it, jest } from "@jest/globals";
import { getTestCategoryScopeError } from "../modules/tests/categoryScope.js";
import { scoreMcqAnswer } from "../shared/utils/scoreAttempt.js";
import { reconcileQuestionOptionIds } from "../modules/questions/questionOptionIdentity.js";
import {
  ensureInitialRevision,
  getLatestPublishedRevision,
  prepareInitialTestRevision,
} from "../modules/tests/testRevisions.service.js";

const resolveFreshAssetAccessUrl = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      toCamel: (row) => ({ ...row }),
      find: jest.fn(async () => []),
    },
  }),
);
jest.unstable_mockModule("../services/core/index.js", () => ({
  rankPredictionService: {},
}));
jest.unstable_mockModule("../infrastructure/events/eventBus.js", () => ({
  emitDomainEvent: jest.fn(),
}));
jest.unstable_mockModule(
  "../infrastructure/storage/storageProvider.js",
  () => ({
    resolveAssetAccessUrl: jest.fn(),
    resolveFreshAssetAccessUrl,
  }),
);
jest.unstable_mockModule("../services/import/testContentStorage.js", () => ({
  readTestContentByPath: jest.fn(),
}));

const {
  extractQuestionsFromRevisionSnapshot,
  prepareFrozenRevisionArtifact,
  fetchAttemptSnapshotQuestions,
  fetchPinnedAttemptQuestions,
  fetchQuestionsByTestId,
  getCorrectOption,
  getQuestionOptionIds,
  normalizeSubmittedAnswers,
  prepareAttemptQuestions,
  refreshPinnedQuestionImages,
  sanitizeQuestionForAttempt,
  saveAttemptQuestionSnapshots,
} = await import("../modules/tests/test.helpers.js");

describe("test question history", () => {
  it.each([{ gradingOnly: true }, { deliveryOnly: true }])(
    "reads ordinary attempt snapshots when staging-only columns are not installed (%o)",
    async (options) => {
      const db = {
        query: jest.fn(async (sql) => {
          if (sql.includes("aqs.content_ordinal")) {
            throw Object.assign(
              new Error("column aqs.content_ordinal does not exist"),
              { code: "42703" },
            );
          }
          return { rows: [] };
        }),
      };
      await expect(
        fetchAttemptSnapshotQuestions(21, db, {
          ...options,
          ownerId: 42,
          testId: 10,
        }),
      ).rejects.toMatchObject({ code: "REVISION_UNAVAILABLE" });
      // No snapshot rows is not a schema error; lookup uses JSON projection
      // of optional artifact_hash and fails closed if owner is unavailable.
      expect(db.query.mock.calls[0][0]).toContain(
        "(to_jsonb(aqs)->>'content_ordinal')::int",
      );
      expect(db.query.mock.calls[1][0]).toContain(
        "to_jsonb(a)->>'artifact_hash'",
      );
      expect(db.query.mock.calls[1][1]).toEqual([21, 42, 10]);
    },
  );

  it("retains the direct compact ordinal projection when the staging schema is known", async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(
      fetchAttemptSnapshotQuestions(21, db, {
        gradingOnly: true,
        artifactPinKnown: true,
      }),
    ).resolves.toEqual([]);
    expect(db.query.mock.calls[0][0]).toContain("aqs.content_ordinal");
  });

  it("reads the current published revision and its snapshot in one query", async () => {
    const existing = {
      id: "rev-id",
      snapshot: { test: { id: 985 }, sections: [] },
    };
    const db = { query: jest.fn().mockResolvedValue({ rows: [existing] }) };
    await expect(ensureInitialRevision(db, 985)).resolves.toBe(existing);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][0]).toContain("created_at, snapshot");
  });

  it("rechecks publication after taking the lock and reuses a concurrent publisher's snapshot", async () => {
    const concurrent = {
      id: "existing",
      status: "published",
      snapshot: { test: { id: 985 }, sections: [], placements: [] },
    };
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [concurrent] }),
    };
    await expect(ensureInitialRevision(db, 985)).resolves.toBe(concurrent);
    expect(db.query).toHaveBeenCalledTimes(3);
    expect(db.query.mock.calls[1][0]).toContain("pg_advisory_xact_lock");
    expect(db.query.mock.calls[2][0]).toContain("status = 'published'");
    expect(db.query.mock.calls.some(([sql]) => /INSERT|UPDATE/.test(sql))).toBe(
      false,
    );
  });

  it("returns the exact new baseline payload without another read or a supersede write", async () => {
    const test = {
      id: 985,
      status: "published",
      duration: 60,
      created_at: new Date(),
      timing_config: { mode: "overall" },
    };
    const placement = {
      question_id: 4,
      public_id: "legacy-q4",
      public_id_uuid: "e3a21111-1111-4111-8111-111111111111",
      correct_option: 1,
    };
    const summary = {
      id: "new-revision",
      test_id: 985,
      status: "published",
      version_number: 3,
    };
    const db = {
      query: jest.fn(async (sql) => {
        if (
          sql.includes("pg_advisory_xact_lock") ||
          sql.includes("status = 'published'")
        )
          return { rows: [] };
        if (sql.includes("SELECT * FROM tests WHERE")) return { rows: [test] };
        if (sql.includes("SELECT * FROM test_sections")) return { rows: [] };
        if (sql.includes("FROM test_questions tq"))
          return { rows: [placement] };
        if (sql.includes("MAX(version_number)")) return { rows: [{ next: 3 }] };
        if (sql.includes("INSERT INTO test_revisions"))
          return { rows: [summary] };
        throw new Error(`Unexpected query: ${sql}`);
      }),
    };
    const result = await ensureInitialRevision(db, 985, 42);
    expect(db.query).toHaveBeenCalledTimes(8);
    const [sql, params] = db.query.mock.calls.at(-1);
    expect(sql).toContain("INSERT INTO test_revisions");
    expect(params.slice(0, 2)).toEqual([985, 3]);
    expect(result).toEqual({ ...summary, snapshot: JSON.parse(params[2]) });
    expect(result.snapshot.placements[0]).toMatchObject(placement);
    expect(
      db.query.mock.calls.find(([q]) =>
        q.includes("FROM test_questions tq"),
      )[0],
    ).toContain("q.public_id, q.public_id_uuid");
    expect(
      db.query.mock.calls.some(([q]) => q.includes("UPDATE test_revisions")),
    ).toBe(false);
  });

  it("fails closed when the revision lock cannot be taken", async () => {
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockRejectedValueOnce(new Error("lock error")),
    };
    await expect(ensureInitialRevision(db, 985)).rejects.toThrow("lock error");
    expect(db.query).toHaveBeenCalledTimes(2);
  });

  it("does not backfill a test that stopped being published", async () => {
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 985, status: "draft" }] }),
    };
    await expect(ensureInitialRevision(db, 985)).resolves.toBeNull();
    expect(db.query).toHaveBeenCalledTimes(4);
  });

  it("prepares a committed snapshot and bounds repeats", async () => {
    const row = {
      id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      status: "published",
      snapshot_version: "123",
      snapshot: { test: { id: 985 }, placements: [{ question_id: 14 }] },
    };
    const client = {
      query: jest.fn(async (sql) => {
        if (sql.includes("pg_try_advisory_xact_lock"))
          return { rows: [{ locked: true }] };
        if (sql.includes("FROM test_revisions")) return { rows: [row] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    const pool = { connect: jest.fn(async () => client) };
    expect(await prepareInitialTestRevision(pool, 985, 50101)).toEqual({
      prepared: true,
    });
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      expect.stringContaining("pg_try_advisory_xact_lock"),
      expect.stringContaining("FROM test_revisions"),
      "COMMIT",
    ]);
    expect(client.query.mock.calls[2][0]).toContain(", snapshot");
    expect(client.release).toHaveBeenCalledTimes(1);
    const lookup = {
      query: jest.fn().mockResolvedValue({
        rows: [{ ...row, snapshot: null }],
      }),
    };
    const cached = await getLatestPublishedRevision(lookup, 985, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(lookup.query).toHaveBeenCalledTimes(1);
    expect(lookup.query.mock.calls[0][1]).toEqual([985, row.id, "123"]);
    expect(lookup.query.mock.calls[0][0]).toContain("xmin::text = $3");
    expect(cached.snapshot).toEqual(row.snapshot);
    expect(cached.preparedSnapshotHit).toBe(true);
    expect(JSON.stringify(cached)).not.toContain("preparedSnapshotHit");
    cached.snapshot.placements[0].question_id = 99;
    const reread = await getLatestPublishedRevision(lookup, 985, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(reread.snapshot).toEqual(row.snapshot);
    const edited = {
      ...row,
      snapshot_version: "124",
      snapshot: { ...row.snapshot, placements: [{ question_id: 17 }] },
    };
    lookup.query.mockResolvedValueOnce({ rows: [edited] });
    const changed = await getLatestPublishedRevision(lookup, 985, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(changed.snapshot).toEqual(edited.snapshot);
    lookup.query.mockResolvedValueOnce({ rows: [] });
    expect(
      await getLatestPublishedRevision(lookup, 985, {
        includeSnapshot: true,
        usePreparedSnapshot: true,
      }),
    ).toBeNull();
    expect(await prepareInitialTestRevision(pool, 986, 50101)).toMatchObject({
      prepared: false,
    });
    expect(pool.connect).toHaveBeenCalledTimes(1);
  });

  it("never caches a preparation that failed to commit", async () => {
    const testId = 6543;
    const row = {
      id: "bbbbbbbb-aaaa-4ccc-8ddd-eeeeeeeeeeee",
      snapshot_version: "444",
      snapshot: { test: { id: testId }, placements: [] },
    };
    const client = {
      query: jest.fn(async (sql) => {
        if (sql === "COMMIT") throw new Error("commit failed");
        if (sql.includes("pg_try_advisory_xact_lock"))
          return { rows: [{ locked: true }] };
        if (sql.includes("FROM test_revisions")) return { rows: [row] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    await expect(
      prepareInitialTestRevision(
        { connect: async () => client },
        testId,
        50103,
      ),
    ).rejects.toThrow("commit failed");
    const db = { query: jest.fn().mockResolvedValue({ rows: [row] }) };
    await getLatestPublishedRevision(db, testId, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(db.query.mock.calls[0][1]).toEqual([testId]);
  });

  it("speculative preparation yields to an active revision transaction", async () => {
    const client = {
      query: jest.fn(async (sql) => ({
        rows: sql.includes("pg_try_advisory_xact_lock")
          ? [{ locked: false }]
          : [],
      })),
      release: jest.fn(),
    };
    const pool = { connect: jest.fn(async () => client) };
    expect(await prepareInitialTestRevision(pool, 985, 50102)).toEqual({
      prepared: false,
      reason: "busy",
    });
    expect(client.query.mock.calls.map(([sql]) => sql)).toEqual([
      "BEGIN",
      expect.stringContaining("pg_try_advisory_xact_lock"),
      "ROLLBACK",
    ]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it("projects out answer and explanation text when delivering pinned questions", async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [
          {
            id: 7,
            question_id: 13,
            text: "Pinned delivery",
            options: ["A", "B"],
            metadata: { snapshotFormat: 2, optionIds: ["a", "b"] },
          },
        ],
      }),
    };
    const [q] = await fetchAttemptSnapshotQuestions(21, db, {
      deliveryOnly: true,
    });
    const sql = db.query.mock.calls[0][0];
    expect(sql).not.toContain("SELECT aqs.*");
    expect(sql).toContain("'answerKey'");
    expect(sql).not.toContain("aqs.explanation");
    expect(sanitizeQuestionForAttempt(q)).toMatchObject({
      questionText: "Pinned delivery",
      optionIds: ["a", "b"],
    });
    expect(sanitizeQuestionForAttempt(q)).not.toHaveProperty("correctAnswer");
  });

  it("never attaches a newly added live passage to a standalone pinned question", async () => {
    const row = {
      id: 7,
      question_id: 13,
      metadata: { snapshotFormat: 2, questionTextHi: null },
      live_passage_content: "Later edit",
      live_passage_title: "Later title",
      live_passage_content_hi: "बाद में",
    };
    const db = { query: jest.fn().mockResolvedValueOnce({ rows: [row] }) };
    const [question] = await fetchAttemptSnapshotQuestions(21, db);
    expect(question.passage).toBeNull();
    expect(question.passageTitle).toBeNull();
    expect(question.passageProvenance).toBeNull();
    const legacyDb = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ...row, metadata: {} }] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const [legacy] = await fetchAttemptSnapshotQuestions(21, legacyDb);
    expect(legacy.passage).toBe("Later edit");
    expect(legacy.passageProvenance).toBe("live");
  });

  it("reads standalone pinned questions in one query but keeps frozen passages", async () => {
    const standalone = {
      id: 7,
      question_id: 13,
      metadata: { snapshotFormat: 2 },
    };
    const db = {
      query: jest.fn().mockResolvedValueOnce({ rows: [standalone] }),
    };
    await expect(fetchAttemptSnapshotQuestions(10, db)).resolves.toMatchObject([
      { id: 13 },
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][0]).toContain(
      "aqs.metadata->'snapshotFormat' IS DISTINCT FROM '2'::jsonb",
    );

    const withPassage = {
      ...standalone,
      metadata: { snapshotFormat: 2, passageKey: "t:fixture" },
    };
    db.query
      .mockResolvedValueOnce({ rows: [withPassage] })
      .mockResolvedValueOnce({
        rows: [{ passage_key: "t:fixture", content: "Frozen passage" }],
      });
    await expect(fetchAttemptSnapshotQuestions(10, db)).resolves.toMatchObject([
      { id: 13, passage: "Frozen passage", passageProvenance: "pinned" },
    ]);
    expect(db.query).toHaveBeenCalledTimes(3);
  });

  it("uses the frozen asset reference to sign a fresh URL and omits storage metadata from delivery", async () => {
    const asset = {
      id: 99,
      metadata: {
        provider: "s3",
        versionId: "v1",
        storageKey: "test/old-image",
      },
    };
    resolveFreshAssetAccessUrl.mockResolvedValueOnce(
      "https://example.invalid/fresh-old-image",
    );
    const questions = [
      {
        id: 40,
        correctAnswer: 1,
        imageAssetId: 99,
        metadata: { versionedImageAsset: asset },
      },
      {
        id: 41,
        correctAnswer: 1,
        imageAssetId: 99,
        metadata: { versionedImageAsset: asset },
      },
    ];
    const revised = (await refreshPinnedQuestionImages(questions)).map(
      sanitizeQuestionForAttempt,
    );
    expect(resolveFreshAssetAccessUrl).toHaveBeenCalledTimes(1);
    expect(
      revised.every(
        (question) =>
          question.imageUrl === "https://example.invalid/fresh-old-image",
      ),
    ).toBe(true);
    expect(revised[0]).not.toHaveProperty("metadata");
    expect(revised[0]).not.toHaveProperty("correctAnswer");
  });

  it("uses pinned public identifiers and remaps a saved multi-answer key for shuffled delivery", async () => {
    const [question] = prepareAttemptQuestions(
      [
        {
          id: 40,
          public_id: "pinned-public",
          options: ["x", "y", "z", "w"],
          type: "multi_correct",
          question_type: "single_correct",
          source_config: { correctAnswerValue: [0, 2] },
        },
      ],
      { shuffleOptions: true },
      "attempt-40",
    );
    const positions = getCorrectOption(question);
    expect(positions.map((index) => question.options[index]).sort()).toEqual([
      "x",
      "z",
    ]);
    expect(sanitizeQuestionForAttempt(question)).toMatchObject({
      questionType: "multi_correct",
    });
    await expect(
      normalizeSubmittedAnswers(
        [{ questionId: "pinned-public", selectedOption: false }],
        [question],
      ),
    ).resolves.toEqual([{ questionId: 40, selectedOption: false }]);
  });

  it("normalizes canonical numeric-string autosave IDs without bank lookups", async () => {
    await expect(
      normalizeSubmittedAnswers([
        { questionId: "42", selectedOption: 0 },
        { questionId: 43, selectedOption: 1 },
      ]),
    ).resolves.toEqual([
      { questionId: 42, selectedOption: 0 },
      { questionId: 43, selectedOption: 1 },
    ]);
  });

  it("keeps explicit identities when duplicate or bilingual choices are edited and reordered", () => {
    const oldQuestion = { id: 2, optionsHi: ["पहला", "पहला"] };
    const oldIds = getQuestionOptionIds(oldQuestion);
    const edited = { ...oldQuestion, optionsHi: ["बदला हुआ", "पहला", "नया"] };
    const submitted = [oldIds[1], oldIds[0], null];
    const { ids } = reconcileQuestionOptionIds(oldQuestion, edited, submitted);
    expect(ids.slice(0, 2)).toEqual(submitted.slice(0, 2));
    expect(oldIds).not.toContain(ids[2]);
    expect(
      getQuestionOptionIds({
        ...edited,
        source_config: { questionOptionIdentity: { version: 1, ids } },
      }),
    ).toEqual(ids);
    expect(
      reconcileQuestionOptionIds(oldQuestion, edited, [
        oldIds[0],
        oldIds[0],
        null,
      ]),
    ).toHaveProperty("error");
  });

  it("gives reordered options the same IDs and remaps a shuffled multiple-choice key", () => {
    const question = {
      id: 14,
      questionText: "Choose two",
      options: ["A", "B", "C", "D"],
      optionsHi: ["A-hi", "B-hi", "C-hi", "D-hi"],
      correctOption: [0, 2],
    };
    const ids = getQuestionOptionIds(question);
    expect(
      getQuestionOptionIds({ ...question, options: ["D", "B", "C", "A"] }),
    ).toEqual([ids[3], ids[1], ids[2], ids[0]]);

    const [first] = prepareAttemptQuestions(
      [question],
      { shuffleOptions: true },
      111,
    );
    const [second] = prepareAttemptQuestions(
      [question],
      { shuffleOptions: true },
      112,
    );
    expect(
      prepareAttemptQuestions([question], { shuffleOptions: true }, 111),
    ).toEqual([first]);
    expect(first.questionRevisionId).toBe(second.questionRevisionId);
    expect(first.answerKeyRevisionId).toBe(second.answerKeyRevisionId);
    expect(first.correctOption.map((index) => first.options[index])).toEqual([
      "A",
      "C",
    ]);
    expect(first.optionIds.map((id) => ids.indexOf(id))).toEqual(
      first.options.map((option) => question.options.indexOf(option)),
    );
    expect(first.optionsHi).toEqual(
      first.options.map((option) => `${option}-hi`),
    );
    expect(
      scoreMcqAnswer({
        selectedOption: first.correctOption,
        correctOption: first.correctOption,
      }).isCorrect,
    ).toBe(true);
  });

  it("freezes order, marks, translations, raw key and revision in one snapshot insert", async () => {
    const client = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 21 }] }),
    };
    await saveAttemptQuestionSnapshots(client, 21, [
      {
        id: 14,
        questionVersionId: 103,
        questionText: "Two choices",
        questionTextHi: null,
        options: ["A", "C"],
        correctOption: [0, 1],
        marks: 0,
      },
    ]);
    const [insertSql, [attemptId, serialized]] = client.query.mock.calls[1];
    const [snapshot] = JSON.parse(serialized);
    expect(insertSql).toContain("jsonb_to_recordset");
    expect(insertSql).toContain("questionSnapshotCount");
    expect(attemptId).toBe(21);
    expect(snapshot).toMatchObject({
      question_id: 14,
      question_version_id: 103,
      order_index: 0,
      marks: 0,
      metadata: {
        snapshotFormat: 2,
        answerKey: [0, 1],
        questionTextHi: null,
        questionRevisionId: expect.any(String),
        answerKeyRevisionId: expect.any(String),
      },
    });

    client.query.mockResolvedValueOnce({
      rows: [{ ...snapshot, question_text_hi: "Added later" }],
    });
    const [saved] = await fetchAttemptSnapshotQuestions(21, client);
    expect(saved).toMatchObject({
      correctAnswer: [0, 1],
      questionTextHi: null,
      marks: 0,
      optionIds: snapshot.metadata.optionIds,
    });
    expect(sanitizeQuestionForAttempt(saved)).not.toHaveProperty(
      "correct_answer",
    );
    expect(sanitizeQuestionForAttempt(saved)).not.toHaveProperty("metadata");
    expect(sanitizeQuestionForAttempt(saved)).not.toHaveProperty(
      "answerKeyRevisionId",
    );
  });

  it("reuses fresh file snapshot delivery without reading the DB again or exposing keys", async () => {
    const input = [
      {
        id: "file-local-1",
        questionNumber: 1,
        questionText: "Question",
        questionTextHi: "प्रश्न",
        options: ["A", "B"],
        optionsHi: ["क", "ख"],
        correctOption: 1,
        explanation: "Private explanation",
        passage: "Shared passage",
        passageHi: "गद्यांश",
        marks: 1,
        negativeMarks: 0.25,
      },
      {
        id: "file-local-2",
        questionNumber: 2,
        questionText: "Another question",
        options: ["C", "D"],
        correctOption: 0,
        passage: "Shared passage",
        passageHi: "गद्यांश",
      },
    ];
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 21 }] }),
    };
    const fresh = await saveAttemptQuestionSnapshots(client, 21, input, {
      newlyInsertedAttempt: true,
      jsonContent: true,
      returnDeliveryQuestions: true,
    });
    expect(client.query).toHaveBeenCalledTimes(1);
    expect(client.query.mock.calls[0][0]).toContain(
      "INSERT INTO attempt_passage_snapshots",
    );
    const rows = JSON.parse(client.query.mock.calls[0][1][1]);
    const passageRows = JSON.parse(client.query.mock.calls[0][1][2]);
    expect(rows.every((row) => row.question_id === null)).toBe(true);
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows })
        .mockResolvedValueOnce({ rows: passageRows }),
    };
    const reread = await fetchAttemptSnapshotQuestions(21, db, {
      deliveryOnly: true,
    });
    const sanitized = fresh.map(sanitizeQuestionForAttempt);
    expect(sanitized).toEqual(reread.map(sanitizeQuestionForAttempt));
    expect(sanitized[0]).toMatchObject({
      id: "file-local-1",
      questionTextHi: "प्रश्न",
      passage: "Shared passage",
      passageHi: "गद्यांश",
      negativeMarks: 0.25,
    });
    expect(JSON.stringify(sanitized)).not.toContain("Private explanation");
    expect(sanitized[0]).not.toHaveProperty("correctAnswer");
    expect(sanitized[0]).not.toHaveProperty("metadata");
    expect(fresh[0].metadata).not.toHaveProperty("answerKey");
  });

  it("reuses complete frozen bank identities without a delivery join", async () => {
    const input = [
      {
        id: 42,
        publicId: "q_383f3a61-11e1-4b37-8f8c-901430cd9bd5",
        publicIdUuid: "383f3a61-11e1-4b37-8f8c-901430cd9bd5",
        questionNumber: 1,
        questionText: "Question",
        options: ["A", "B"],
        correctOption: 1,
        explanation: "private",
        passage: "A frozen passage",
        passageHi: "गद्यांश",
        marks: 1,
        negativeMarks: 0.25,
      },
    ];
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 21 }] }),
    };
    const fresh = await saveAttemptQuestionSnapshots(client, 21, input, {
      newlyInsertedAttempt: true,
      returnDeliveryQuestions: true,
    });
    const rows = JSON.parse(client.query.mock.calls[0][1][1]);
    const passages = JSON.parse(client.query.mock.calls[0][1][2]);
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({
          rows: rows.map((row) => ({
            ...row,
            public_id: "changed-live-id",
            public_id_uuid: "changed-live-uuid",
          })),
        })
        .mockResolvedValueOnce({ rows: passages }),
    };
    const loaded = await fetchAttemptSnapshotQuestions(21, db, {
      deliveryOnly: true,
    });
    expect(fresh.map(sanitizeQuestionForAttempt)).toEqual(
      loaded.map(sanitizeQuestionForAttempt),
    );
    expect(sanitizeQuestionForAttempt(fresh[0])).toMatchObject({
      id: 42,
      _id: 42,
      publicId: input[0].publicId,
      passage: "A frozen passage",
    });
    expect(JSON.stringify(sanitizeQuestionForAttempt(fresh[0]))).not.toContain(
      "private",
    );
    expect(fresh[0].metadata).not.toHaveProperty("answerKey");

    const missing = { ...input[0], publicId: null, publicIdUuid: null };
    const oldClient = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 21 }] }),
    };
    await expect(
      saveAttemptQuestionSnapshots(oldClient, 21, [missing], {
        newlyInsertedAttempt: true,
        returnDeliveryQuestions: true,
      }),
    ).resolves.toBeNull();
  });

  it("falls back to the DB when fresh snapshot delivery cannot preserve IDs", async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 21 }] }),
    };
    const fresh = await saveAttemptQuestionSnapshots(
      client,
      21,
      [
        {
          questionText: "Missing source ID",
          options: ["A", "B"],
          correctOption: 0,
        },
      ],
      {
        newlyInsertedAttempt: true,
        jsonContent: true,
        returnDeliveryQuestions: true,
      },
    );
    expect(fresh).toBeNull();
  });

  it("skips the existence probe only for a newly inserted attempt", async () => {
    const questions = [
      {
        id: 14,
        questionText: "Question",
        options: ["A", "B"],
        correctOption: 0,
      },
    ];
    const fresh = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 21 }] }),
    };
    await saveAttemptQuestionSnapshots(fresh, 21, questions, {
      newlyInsertedAttempt: true,
    });
    expect(fresh.query).toHaveBeenCalledTimes(1);
    expect(fresh.query.mock.calls[0][0]).toContain(
      "INSERT INTO attempt_question_snapshots",
    );
    const resumed = {
      query: jest.fn().mockResolvedValue({ rows: [{ id: 1 }] }),
    };
    await saveAttemptQuestionSnapshots(resumed, 21, questions);
    expect(resumed.query).toHaveBeenCalledTimes(1);
    expect(resumed.query.mock.calls[0][0]).toContain(
      "SELECT 1 FROM attempt_question_snapshots",
    );
  });

  it("freezes optional authoring speed guidance without leaking it during the attempt", async () => {
    const client = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [{ id: 21 }] }),
    };
    await saveAttemptQuestionSnapshots(client, 21, [
      {
        id: 14,
        questionText: "Fast question",
        options: ["A", "B"],
        correctOption: 0,
        source_config: {
          speed_drill: {
            speed_tip: "Use the unit digit.",
            target_seconds: 25,
            predicted_weight: "High",
            method: "Check the units first",
            trap: "Do not multiply first",
          },
        },
      },
    ]);
    const [snapshot] = JSON.parse(client.query.mock.calls[1][1][1]);
    expect(snapshot.metadata.reviewSpeedGuidance).toEqual({
      speedTip: "Use the unit digit.",
      targetSeconds: 25,
      predictedWeight: "High",
      method: "Check the units first",
      trap: "Do not multiply first",
    });
    client.query
      .mockResolvedValueOnce({ rows: [snapshot] })
      .mockResolvedValueOnce({ rows: [] });
    const [saved] = await fetchAttemptSnapshotQuestions(21, client);
    expect(saved).toMatchObject(snapshot.metadata.reviewSpeedGuidance);
    const active = sanitizeQuestionForAttempt(saved);
    for (const key of Object.keys(snapshot.metadata.reviewSpeedGuidance)) {
      expect(active).not.toHaveProperty(key);
    }
  });

  it("fails closed if persisted snapshot rows are not visible", async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(
      fetchPinnedAttemptQuestions(
        {
          id: 21,
          metadata: { questionSnapshotCount: 1 },
        },
        db,
      ),
    ).rejects.toMatchObject({ code: "REVISION_UNAVAILABLE" });
    await expect(fetchPinnedAttemptQuestions({ id: 20 }, db)).resolves.toEqual(
      [],
    );
  });

  it("only reads active canonical junctions and their section", async () => {
    const db = { query: jest.fn().mockResolvedValueOnce({ rows: [] }) };
    await expect(fetchQuestionsByTestId(27, db)).resolves.toEqual([]);
    expect(db.query).toHaveBeenCalledWith(
      expect.stringContaining(
        "JOIN test_questions tq ON tq.question_id = q.id AND tq.test_id = $1",
      ),
      [27],
    );
    expect(db.query.mock.calls[0][0]).toContain("COALESCE(tq.marks, q.marks)");
    expect(db.query.mock.calls[0][0]).toContain("tq.section_id AS section_id");
    expect(db.query.mock.calls[0][0]).toContain(
      "NOT COALESCE(tq.is_deleted, false)",
    );
    expect(db.query.mock.calls[0][0]).not.toMatch(/(?<!t)q\.test_id/);
  });
});

describe("test category scope", () => {
  it("requires all assigned stages and the series to match the category", async () => {
    const db = {
      query: jest
        .fn()
        .mockResolvedValue({ rows: [{ stage_ids: [2], series_ids: [3] }] }),
    };
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toBeNull();
    await expect(getTestCategoryScopeError(db, 10, 4, [2])).resolves.toMatch(
      /series/,
    );
    await expect(getTestCategoryScopeError(db, 10, 3, [2, 4])).resolves.toMatch(
      /stages/,
    );
    await expect(getTestCategoryScopeError(db, 10, 3, [])).resolves.toMatch(
      /stages/,
    );
    db.query.mockResolvedValueOnce({
      rows: [{ stage_ids: [], series_ids: [] }],
    });
    await expect(
      getTestCategoryScopeError(db, 10, null, []),
    ).resolves.toBeNull();
  });
  it("validates local scoped ancestry without inheriting global restrictions", async () => {
    const assigned = {
      id: 10,
      stage_id: 2,
      parent_id: 20,
      is_visible: true,
      available: true,
    };
    const parent = { ...assigned, id: 20, parent_id: null };
    const rows = (scoped_nodes) => ({
      rows: [
        {
          blocked_ancestry: true,
          ancestor_scopes: [[]],
          scoped_nodes,
        },
      ],
    });
    const db = {
      query: jest.fn().mockResolvedValue(rows([assigned, parent])),
    };

    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toBeNull();
    await expect(getTestCategoryScopeError(db, 10, 3, [2, 4])).resolves.toMatch(
      /assigned series-stage tree/,
    );
    for (const brokenParent of [
      { ...parent, is_visible: false },
      { ...parent, available: false },
      { ...parent, parent_id: 10 },
      { ...parent, stage_id: 4 },
    ]) {
      db.query.mockResolvedValueOnce(rows([assigned, brokenParent]));
      await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toMatch(
        /assigned series-stage tree/,
      );
    }
    db.query.mockResolvedValueOnce(rows([{ ...assigned, parent_id: null }]));
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toBeNull();
  });

  it("enforces legacy parent series and stages for an unassigned category", async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [{ legacy_ancestors: [{ series: [3], stages: [2] }] }],
      }),
    };
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toBeNull();
    await expect(getTestCategoryScopeError(db, 10, 3, [4])).resolves.toMatch(
      /parent/,
    );
    await expect(getTestCategoryScopeError(db, 10, 4, [2])).resolves.toMatch(
      /parent/,
    );
  });

  it("applies exact pairs on the selected category and all configured ancestors", async () => {
    const scope = {
      stage_ids: [9],
      series_ids: [10],
      series_stage_scopes: [
        { seriesId: 3, stageId: 2 },
        { seriesId: 4, stageId: 5 },
      ],
      ancestor_scopes: [null, [{ seriesId: 3, stageId: 2 }]],
    };
    const db = { query: jest.fn().mockResolvedValue({ rows: [scope] }) };
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toBeNull();
    await expect(getTestCategoryScopeError(db, 10, 4, [5])).resolves.toMatch(
      /parent/,
    );
    db.query.mockResolvedValueOnce({
      rows: [{ ...scope, ancestor_scopes: [] }],
    });
    await expect(getTestCategoryScopeError(db, 10, 3, [5])).resolves.toMatch(
      /combination/,
    );
    db.query.mockResolvedValueOnce({
      rows: [{ ...scope, blocked_ancestry: true }],
    });
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toMatch(
      /unavailable/,
    );
    db.query.mockResolvedValueOnce({
      rows: [{ ...scope, series_stage_scopes: [] }],
    });
    await expect(getTestCategoryScopeError(db, 10, 3, [2])).resolves.toMatch(
      /combination/,
    );
    expect(db.query.mock.calls[0][0]).toContain(
      "parent.id <> ALL(lineage.visited)",
    );
  });
});

describe("staging whole-revision actual snapshot helper integration", () => {
  const rev = "11111111-1111-4111-8111-111111111111";
  const hash = "a".repeat(64);
  const placement = (id) => ({
    question_id: id,
    public_id: "q-" + id,
    public_id_uuid: "e3a21111-1111-4111-8111-" + String(id).padStart(12, "0"),
    question_text: "Question " + id,
    question_text_hi: "हिन्दी " + id,
    question_type: "single_correct",
    options: ["A", "B", "C", "D"],
    options_hi: ["अ", "ब", "स", "द"],
    correct_option: 1,
    explanation: "Because " + id,
    explanation_hi: "समाधान " + id,
    marks: 2,
    negative_marks: 0.5,
  });
  const revision = {
    id: rev,
    snapshot: {
      test: { id: 987, content_source: "database" },
      placements: [placement(41), placement(42)],
      sections: [],
    },
  };
  const withFlag = async (fn) => {
    const old = process.env.TRSTPREP_REVISION_ARTIFACTS;
    process.env.TRSTPREP_REVISION_ARTIFACTS = "true";
    try {
      return await fn();
    } finally {
      if (old === undefined) delete process.env.TRSTPREP_REVISION_ARTIFACTS;
      else process.env.TRSTPREP_REVISION_ARTIFACTS = old;
    }
  };
  it("prepares and pins exact shuffled source ordinal payload with safe fresh delivery; rejects media and duplicate placements", async () =>
    withFlag(async () => {
      const prepDb = {
        query: jest.fn().mockResolvedValue({ rows: [{ artifact_hash: hash }] }),
      };
      const prepared = await prepareFrozenRevisionArtifact(prepDb, revision);
      expect(prepared?.hash).toBe(hash);
      expect(prepDb.query).toHaveBeenCalledTimes(1);
      const { questionBodies } = JSON.parse(prepDb.query.mock.calls[0][1][1]);
      const questions = prepareAttemptQuestions(
        extractQuestionsFromRevisionSnapshot(revision),
        { shuffleQuestions: true, shuffleOptions: true },
        171,
      );
      const onArtifactPinned = jest.fn();
      const client = {
        query: jest.fn().mockResolvedValue({
          rows: [{ id: 171, question_count: "2", passage_count: "0" }],
        }),
      };
      const delivery = await saveAttemptQuestionSnapshots(
        client,
        171,
        questions,
        {
          newlyInsertedAttempt: true,
          preparedArtifact: prepared,
          revisionId: rev,
          ownerId: 42,
          testId: 10,
          onArtifactPinned,
          returnDeliveryQuestions: true,
        },
      );
      expect(client.query).toHaveBeenCalledTimes(1);
      expect(client.query.mock.calls[0][0]).toContain(
        "persist_revision_manifest",
      );
      const manifest = JSON.parse(client.query.mock.calls[0][1][4]);
      expect(manifest.map((q) => q.content_ordinal)).toEqual(
        questions.map((q) => q.sourcePlacementOrdinal),
      );
      expect(
        manifest.every(
          (q) => !Object.hasOwn(q, "text") && !Object.hasOwn(q, "explanation"),
        ),
      ).toBe(true);
      expect(onArtifactPinned).toHaveBeenCalledWith(hash);
      expect(delivery.map((q) => q.questionText)).toEqual(
        manifest.map((q) => questionBodies[q.content_ordinal].text),
      );
      expect(
        delivery
          .map((q) => sanitizeQuestionForAttempt(q))
          .every(
            (q) =>
              !Object.hasOwn(q, "correctAnswer") &&
              !Object.hasOwn(q, "explanation"),
          ),
      ).toBe(true);
      const duplicate = {
        ...revision,
        snapshot: {
          ...revision.snapshot,
          placements: [placement(41), placement(41)],
        },
      };
      expect(await prepareFrozenRevisionArtifact(prepDb, duplicate)).toBeNull();
      const image = {
        ...revision,
        snapshot: {
          ...revision.snapshot,
          placements: [
            { ...placement(41), image_url: "https://example.com/image.png" },
            placement(42),
          ],
        },
      };
      expect(await prepareFrozenRevisionArtifact(prepDb, image)).toBeNull();
      const changed = questions.map((q, i) =>
        i === 0 ? { ...q, questionText: "changed" } : q,
      );
      const legacy = {
        query: jest.fn().mockResolvedValue({ rows: [{ id: 172 }] }),
      };
      await saveAttemptQuestionSnapshots(legacy, 172, changed, {
        newlyInsertedAttempt: true,
        preparedArtifact: prepared,
        revisionId: rev,
      });
      expect(legacy.query.mock.calls[0][0]).toContain(
        "INSERT INTO attempt_question_snapshots",
      );
    }));
  it("maps exact artifact row reads and fails closed when pin not visible", async () =>
    withFlag(async () => {
      const prepDb = {
        query: jest.fn().mockResolvedValue({ rows: [{ artifact_hash: hash }] }),
      };
      const prepared = await prepareFrozenRevisionArtifact(prepDb, revision);
      const body = JSON.parse(prepDb.query.mock.calls[0][1][1]);
      const questions = prepareAttemptQuestions(
        extractQuestionsFromRevisionSnapshot(revision),
        { shuffleQuestions: true, shuffleOptions: true },
        171,
      );
      const client = {
        query: jest.fn().mockResolvedValue({
          rows: [{ id: 171, question_count: "2", passage_count: "0" }],
        }),
      };
      await saveAttemptQuestionSnapshots(client, 171, questions, {
        newlyInsertedAttempt: true,
        preparedArtifact: prepared,
        revisionId: rev,
        ownerId: 42,
        testId: 10,
      });
      const physical = JSON.parse(client.query.mock.calls[0][1][4]).map(
        (q, i) => ({
          ...q,
          id: i + 100,
          attempt_id: 171,
          text: "",
          explanation: null,
        }),
      );
      const payload = [
        {
          kind: "artifact",
          payload: body,
          attempt_meta: { questionSnapshotCount: 2 },
        },
        ...physical.map((q) => ({ kind: "question", payload: q })),
      ];
      const db = { query: jest.fn().mockResolvedValue({ rows: payload }) };
      const attempt = {
        id: 171,
        user_id: 42,
        test_id: 10,
        artifact_hash: hash,
        metadata: { questionSnapshotCount: 2, artifactSnapshot: true },
      };
      const full = await fetchPinnedAttemptQuestions(attempt, db);
      expect(full.map((q) => q.questionText)).toEqual(
        physical.map((q) => body.questionBodies[q.content_ordinal].text),
      );
      const delivery = (
        await fetchPinnedAttemptQuestions(attempt, db, { deliveryOnly: true })
      ).map(sanitizeQuestionForAttempt);
      expect(
        delivery.every(
          (q) =>
            !Object.hasOwn(q, "correctAnswer") &&
            !Object.hasOwn(q, "explanation") &&
            !Object.hasOwn(q, "sourcePlacementOrdinal"),
        ),
      ).toBe(true);
      db.query.mockResolvedValueOnce({ rows: [] });
      await expect(
        fetchPinnedAttemptQuestions(attempt, db),
      ).rejects.toMatchObject({ code: "REVISION_UNAVAILABLE" });
    }));
});

describe("stage artifact prepare commit and revision cache", () => {
  it("promotes artifact only after commit, preserves private immutable cache and invalidates on xmin change", async () => {
    const testId = 9911,
      row = {
        id: "bbbbbbbb-aaaa-4ccc-8ddd-eeeeeeeeeeee",
        status: "published",
        snapshot_version: "510",
        snapshot: { test: { id: testId }, placements: [{ question_id: 14 }] },
      };
    const artifact = {
      hash: "a".repeat(64),
      revisionId: row.id,
      questions: ["digest"],
      passages: [],
    };
    const phases = [];
    const client = {
      query: jest.fn(async (sql) => {
        phases.push(sql);
        if (sql.includes("pg_try_advisory_xact_lock"))
          return { rows: [{ locked: true }] };
        if (sql.includes("FROM test_revisions")) return { rows: [row] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    await expect(
      prepareInitialTestRevision(
        { connect: async () => client },
        testId,
        52101,
        {
          prepareArtifact: async (c, r) => {
            expect(c).toBe(client);
            expect(r).toBe(row);
            phases.push("artifact");
            return artifact;
          },
        },
      ),
    ).resolves.toEqual({ prepared: true });
    expect(phases.slice(-2)).toEqual(["artifact", "COMMIT"]);
    const lookup = {
      query: jest
        .fn()
        .mockResolvedValue({ rows: [{ ...row, snapshot: null }] }),
    };
    const cached = await getLatestPublishedRevision(lookup, testId, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(cached.preparedArtifact).toEqual(artifact);
    expect(JSON.stringify(cached)).not.toContain("preparedArtifact");
    cached.preparedArtifact.questions[0] = "modified";
    expect(
      (
        await getLatestPublishedRevision(lookup, testId, {
          includeSnapshot: true,
          usePreparedSnapshot: true,
        })
      ).preparedArtifact,
    ).toEqual(artifact);
    lookup.query.mockResolvedValueOnce({
      rows: [{ ...row, snapshot_version: "511" }],
    });
    const edited = await getLatestPublishedRevision(lookup, testId, {
      includeSnapshot: true,
      usePreparedSnapshot: true,
    });
    expect(edited.preparedArtifact).toBeUndefined();
  });
  it("does not cache an artifact from a failed commit", async () => {
    const testId = 9912,
      row = {
        id: "cccccccc-aaaa-4ccc-8ddd-eeeeeeeeeeee",
        status: "published",
        snapshot_version: "512",
        snapshot: { test: { id: testId }, placements: [{ question_id: 21 }] },
      };
    const client = {
      query: jest.fn(async (sql) => {
        if (sql === "COMMIT") throw Error("commit failed");
        if (sql.includes("pg_try_advisory_xact_lock"))
          return { rows: [{ locked: true }] };
        if (sql.includes("FROM test_revisions")) return { rows: [row] };
        return { rows: [] };
      }),
      release: jest.fn(),
    };
    await expect(
      prepareInitialTestRevision(
        { connect: async () => client },
        testId,
        52102,
        {
          prepareArtifact: async () => ({
            hash: "a".repeat(64),
            revisionId: row.id,
            questions: ["digest"],
            passages: [],
          }),
        },
      ),
    ).rejects.toThrow("commit failed");
    expect(client.query.mock.calls.map(([q]) => q)).toContain("ROLLBACK");
    const lookup = { query: jest.fn().mockResolvedValue({ rows: [row] }) };
    expect(
      (
        await getLatestPublishedRevision(lookup, testId, {
          includeSnapshot: true,
          usePreparedSnapshot: true,
        })
      ).preparedArtifact,
    ).toBeUndefined();
    expect(lookup.query.mock.calls[0][0]).not.toContain("CASE WHEN id");
  });
});

it("fails closed when latest result projection lacks physical questions and pin", async () => {
  const db = {
    query: jest
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ artifact_hash: "a".repeat(64) }] }),
  };
  await expect(
    fetchPinnedAttemptQuestions({ id: 171, user_id: 42, test_id: 10 }, db),
  ).rejects.toMatchObject({ code: "REVISION_UNAVAILABLE" });
  expect(db.query.mock.calls[1][1]).toEqual([171, 42, 10]);
  const old = { query: jest.fn().mockResolvedValue({ rows: [] }) };
  expect(
    await fetchPinnedAttemptQuestions(
      { id: 172, user_id: 42, test_id: 10, artifact_hash: null },
      old,
    ),
  ).toEqual([]);
  expect(old.query).toHaveBeenCalledTimes(1);
});
