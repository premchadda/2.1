import assert from "node:assert/strict";
import test from "node:test";
import {
  importQuestionBankBundle,
  packQuestionBank,
  verifyQuestionBank,
} from "../portable-question-bank.mjs";

const paper = {
  officialPaperId: "ssc-paper-2026-shift-1",
  title: "Synthetic paper",
  duration: 60,
  totalMarks: 2,
  totalQuestions: 1,
  examCategoryId: "ssc",
  examId: "ssc-cgl",
  stageId: "tier-1",
  testSeriesId: "sandbox-series",
  categoryId: "previous-year",
  sections: [
    {
      name: "Maths",
      subjectId: "mathematics",
      questions: [
        {
          officialQuestionId: "source-q-1",
          options_bilingual: {
            en: ["Two", "Three"],
            hi: ["\u0926\u094b", "\u0924\u0940\u0928"],
          },
          text: { en: "Solve $x^2=4$", hi: "\u0939\u0932 $x^2=4$" },
          correctAnswer: 1,
          marks: 2,
          negativeMarks: 0.5,
          chapterId: "algebra",
          topicId: "equations",
          source: { locator: "p1/q1" },
          media: [{ assetId: "diagram-1", assetVersionId: "v1" }],
        },
      ],
    },
  ],
};
const png = {
  assetId: "diagram-1",
  versionId: "v1",
  fileName: "diagram.png",
  mimeType: "image/png",
  bytes: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]),
};
const encode = (value = paper) =>
  Buffer.from(`\ufeff${JSON.stringify(value, null, 2)}\r\n`, "utf8");

const importEnv = {
  QUESTION_BANK_IMPORT_URL: "http://127.0.0.1:5001",
  QUESTION_BANK_IMPORT_TOKEN: "test-access",
  QUESTION_BANK_IMPORT_CSRF_TOKEN: "test-csrf",
};

test("uploads a verified image version and attaches its canonical row to both first import and retry", async () => {
  const bundle = packQuestionBank(encode(), [png]);
  const bodies = [];
  const uploaded = [];
  const fetcher = async (url, request) => {
    const body = request.body;
    const file = body.get("file");
    assert.equal(request.redirect, "error");
    assert.equal(request.headers["x-csrf-token"], "test-csrf");
    if (url.pathname.endsWith("/preview")) {
      assert.equal(
        JSON.parse(await file.text()).sections[0].questions[0].imageAssetId,
        undefined,
      );
      return Response.json({ success: true, data: { errors: [] } });
    }
    if (url.pathname.endsWith("/upload")) {
      assert.deepEqual(Buffer.from(await file.arrayBuffer()), png.bytes);
      const asset = {
        id: 45,
        assetId: body.get("assetId"),
        versionId: body.get("versionId"),
        sha256: body.get("sha256"),
      };
      uploaded.push(asset);
      return Response.json({ success: true, data: asset });
    }
    assert.equal(url.pathname, "/api/import/full-test/import");
    bodies.push(await file.text());
    return Response.json({
      success: true,
      data: { testId: 60, questionsCreated: bodies.length === 1 ? 1 : 0 },
    });
  };
  assert.deepEqual(await importQuestionBankBundle(bundle, importEnv, fetcher), {
    testId: 60,
    questionsCreated: 1,
    mediaVersionsResolved: 1,
  });
  assert.equal(
    (await importQuestionBankBundle(bundle, importEnv, fetcher))
      .questionsCreated,
    0,
  );
  assert.equal(bodies[0], bodies[1]);
  const question = JSON.parse(bodies[0]).sections[0].questions[0];
  assert.equal(question.imageAssetId, 45);
  assert.deepEqual(question.source.portableMedia, [
    { path: "media.0", ...uploaded[0] },
  ]);
  assert.deepEqual(verifyQuestionBank(bundle).paperBytes, encode());
});

test("refuses missing versions and non-staging remote endpoints before making requests", async () => {
  const noRequests = () => assert.fail("No request expected");
  await assert.rejects(
    importQuestionBankBundle(packQuestionBank(encode()), importEnv, noRequests),
    /Missing referenced media/,
  );
  await assert.rejects(
    importQuestionBankBundle(
      packQuestionBank(encode(), [png]),
      {
        ...importEnv,
        QUESTION_BANK_IMPORT_URL: "https://server.example.invalid",
      },
      noRequests,
    ),
    /explicitly configured HTTPS staging/,
  );
});

test("preserves exact paper bytes, identifiers, maths, bilingual content, and media", () => {
  const source = encode();
  const bundle = packQuestionBank(source, [png]);
  const checked = verifyQuestionBank(JSON.parse(JSON.stringify(bundle)));
  assert.deepEqual(checked.paperBytes, source);
  assert.equal(checked.summary.paperId, paper.officialPaperId);
  assert.equal(checked.summary.questionCount, 1);
  assert.deepEqual(checked.assets[0].bytes, png.bytes);
  assert.equal(checked.assets[0].assetId, png.assetId);
  assert.equal(checked.assets[0].versionId, png.versionId);
  assert.deepEqual(
    checked.summary.issues.map(({ code }) => code),
    ["bundled-media-requires-package-import"],
  );
  assert.deepEqual(
    packQuestionBank(checked.paperBytes, checked.assets),
    bundle,
  );
});

test("rejects changed checksums, false MIME information, and unsafe or colliding media names", () => {
  const bundle = packQuestionBank(encode(), [png]);
  bundle.assets[0].sha256 = "0".repeat(64);
  assert.throws(() => verifyQuestionBank(bundle), /checksum mismatch/);
  assert.throws(
    () => packQuestionBank(encode(), [{ ...png, sha256: "0".repeat(64) }]),
    /manifest checksum/,
  );
  assert.throws(
    () => packQuestionBank(encode(), [{ ...png, bytes: Buffer.from("text") }]),
    /declared MIME/,
  );
  assert.throws(
    () => packQuestionBank(encode(), [{ ...png, fileName: "../diagram.png" }]),
    /safe basename/,
  );
  assert.throws(
    () => packQuestionBank(encode(), [{ ...png, fileName: "con.png" }]),
    /safe basename/,
  );
  assert.throws(
    () =>
      packQuestionBank(encode(), [
        png,
        { ...png, assetId: "another", fileName: "DIAGRAM.png" },
      ]),
    /Duplicate asset/,
  );
});

test("requires stable paper and question identities throughout the payload", () => {
  assert.throws(
    () => packQuestionBank(encode({ ...paper, officialPaperId: "" })),
    /official paper ID/,
  );
  const duplicate = structuredClone(paper);
  duplicate.sections[0].questions.push(duplicate.sections[0].questions[0]);
  assert.throws(
    () => packQuestionBank(encode(duplicate)),
    /unique official question ID/,
  );
  const bundle = packQuestionBank(encode());
  bundle.paper.paperId = "other";
  assert.throws(
    () => verifyQuestionBank(bundle),
    /identity or question inventory/,
  );
});

test("reports import compatibility gaps without rewriting the paper", () => {
  const example = structuredClone(paper);
  const question = example.sections[0].questions[0];
  question.questionType = "msq";
  question.correctAnswer = [1, 2];
  question.optionIds = ["option-1", "option-2"];
  question.imageUrl = "https://example.invalid/figure.png";
  const source = encode(example);
  const checked = verifyQuestionBank(packQuestionBank(source));
  assert.deepEqual(checked.paperBytes, source);
  assert.deepEqual(
    new Set(checked.summary.issues.map(({ code }) => code)),
    new Set([
      "answer-type-requires-separate-import-verification",
      "option-revision-or-display-identifiers-may-be-reassigned-by-importer",
      "legacy-media-reference-requires-reconciliation",
      "missing-packaged-media-version",
      "bundled-media-requires-package-import",
    ]),
  );
});
