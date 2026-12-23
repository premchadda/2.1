import { jest, describe, it, expect } from "@jest/globals";
import {
  registerRevisionArtifact,
  artifactManifest,
  readRevisionArtifactRows,
} from "../modules/tests/revisionArtifact.js";
const HASH = "a".repeat(64),
  REV = "11111111-1111-4111-8111-111111111111";
const make = (i, order = i) => ({
  question_id: 701,
  question_number: order + 1,
  order_index: order,
  content_ordinal: i,
  text: "q" + i,
  explanation: "why" + i,
  options: ["A", "B"],
  correct_answer: 0,
  metadata: {
    snapshotFormat: 2,
    questionTextHi: "hi" + i,
    explanationHi: "whyhi" + i,
    answerKey: 0,
    optionIds: ["a", "b"],
    answerOptionIds: ["a"],
    versionedImageAsset: { id: 1, metadata: { versionId: "v1" } },
    sourceQuestionId: 701,
  },
});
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
describe("revision artifact staged helpers", () => {
  it("maps duplicate IDs by source placement ordinal and exact body; preserves per-attempt asset overlay", async () =>
    withFlag(async () => {
      const db = {
        query: jest.fn().mockResolvedValue({ rows: [{ artifact_hash: HASH }] }),
      };
      const prep = await registerRevisionArtifact(
        db,
        REV,
        [make(0), make(1)],
        [],
      );
      const reversed = [
        make(1, 0),
        {
          ...make(0, 1),
          metadata: {
            ...make(0).metadata,
            versionedImageAsset: { id: 1, metadata: { versionId: "v2" } },
          },
        },
      ];
      const manifest = artifactManifest(prep, REV, reversed, []);
      expect(manifest.questions.map((q) => q.content_ordinal)).toEqual([1, 0]);
      expect(
        manifest.questions[1].metadata.versionedImageAsset.metadata.versionId,
      ).toBe("v2");
      expect(manifest.questions[0]).not.toHaveProperty("explanation");
      expect(artifactManifest(prep, REV, [make(0), make(0)], [])).toBeNull();
      expect(
        artifactManifest(
          prep,
          REV,
          [{ ...make(0), text: "edited" }, make(1)],
          [],
        ),
      ).toBeNull();
      expect(
        artifactManifest(prep, "other", [make(0), make(1)], []),
      ).toBeNull();
      expect(artifactManifest({ hash: HASH }, REV, [make(0)], [])).toBeNull();
    }));
  it("fails closed for inaccessible or missing artifact", async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await expect(
      readRevisionArtifactRows(db, 1, HASH, { ownerId: 42, testId: 10 }),
    ).rejects.toMatchObject({
      code: "REVISION_UNAVAILABLE",
    });
  });
  it("reconstructs exact shuffled content and rejects duplicate ordinal; delivery omits answer and explanation even if present", async () => {
    const q0 = make(0, 1),
      q1 = make(1, 0);
    const physical = (q) => ({
      ...q,
      text: "",
      explanation: null,
      metadata: {
        snapshotFormat: 2,
        answerKey: 0,
        optionIds: ["a", "b"],
        answerOptionIds: ["a"],
        versionedImageAsset: q.metadata.versionedImageAsset,
      },
    });
    const body = {
      questionBodies: [
        {
          text: q0.text,
          explanation: q0.explanation,
          metadata: {
            questionTextHi: q0.metadata.questionTextHi,
            explanationHi: q0.metadata.explanationHi,
          },
        },
        {
          text: q1.text,
          explanation: q1.explanation,
          metadata: {
            questionTextHi: q1.metadata.questionTextHi,
            explanationHi: q1.metadata.explanationHi,
          },
        },
      ],
      passageBodies: [],
    };
    const payload = [
      {
        kind: "artifact",
        payload: body,
        attempt_meta: { questionSnapshotCount: 2 },
      },
      { kind: "question", payload: physical(q0) },
      { kind: "question", payload: physical(q1) },
    ];
    const db = { query: jest.fn().mockResolvedValue({ rows: payload }) };
    const out = await readRevisionArtifactRows(db, 1, HASH, {
      ownerId: 42,
      testId: 10,
    });
    expect(db.query.mock.calls[0][0]).toContain(
      "a.user_id=$5 AND a.test_id=$6",
    );
    expect(db.query.mock.calls[0][1].slice(-2)).toEqual([42, 10]);
    expect(out.questions.map((q) => q.text)).toEqual(["q1", "q0"]);
    expect(out.questions[1].metadata.explanationHi).toBe("whyhi0");
    const delivery = await readRevisionArtifactRows(db, 1, HASH, {
      deliveryOnly: true,
      ownerId: 42,
      testId: 10,
    });
    expect(delivery.questions[0]).not.toHaveProperty("correct_answer");
    expect(delivery.questions[0]).not.toHaveProperty("explanation");
    expect(delivery.questions[0].metadata).not.toHaveProperty("answerKey");
    expect(delivery.questions[0].metadata).not.toHaveProperty(
      "answerOptionIds",
    );
    expect(delivery.questions[0].metadata).not.toHaveProperty("explanationHi");
    db.query.mockResolvedValueOnce({
      rows: [payload[0], payload[1], payload[1]],
    });
    await expect(
      readRevisionArtifactRows(db, 1, HASH, { ownerId: 42, testId: 10 }),
    ).rejects.toMatchObject({
      code: "REVISION_UNAVAILABLE",
    });
  });
});
