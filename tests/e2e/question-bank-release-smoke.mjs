import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const loopbackHosts = new Set(["127.0.0.1", "::1", "[::1]", "localhost"]);

function smokeConfig(env) {
  const required = (key) => {
    if (!env[key]) throw new Error(`Missing smoke fixture setting ${key}`);
    return env[key];
  };
  const base = new URL(required("QUESTION_BANK_SMOKE_URL"));
  if (
    !["http:", "https:"].includes(base.protocol) ||
    base.username ||
    base.password
  ) {
    throw new Error("Expected an HTTP API origin without embedded credentials");
  }
  if (
    !loopbackHosts.has(base.hostname) &&
    env.QUESTION_BANK_SMOKE_TARGET !== "staging"
  ) {
    throw new Error(
      "Set QUESTION_BANK_SMOKE_TARGET=staging for a disposable remote fixture",
    );
  }

  const user = (role) => ({
    email: required(`QUESTION_BANK_SMOKE_${role}_EMAIL`),
    password: required(`QUESTION_BANK_SMOKE_${role}_PASSWORD`),
  });
  const test = required("QUESTION_BANK_SMOKE_TEST");
  const pypTest = required("QUESTION_BANK_SMOKE_PYP_TEST");
  const incompleteTest = required("QUESTION_BANK_SMOKE_INCOMPLETE_TEST");
  if (new Set([test, pypTest, incompleteTest]).size !== 3)
    throw new Error(
      "The standard, PYP and incomplete fixture tests must be distinct",
    );
  if (!/^[1-9]\d*$/.test(incompleteTest))
    throw new Error(
      "Bulk publish requires the incomplete fixture's internal numeric ID",
    );
  const learner = user("LEARNER");
  const observer = user("OBSERVER");
  const admin = user("ADMIN");
  if (
    new Set(
      [learner, observer, admin].map(({ email }) => email.trim().toLowerCase()),
    ).size !== 3
  ) {
    throw new Error(
      "Distinct admin, learner and observer accounts are required",
    );
  }
  return {
    origin: base.origin,
    requestOrigin: env.QUESTION_BANK_SMOKE_ORIGIN || base.origin,
    adminApiKey: env.QUESTION_BANK_SMOKE_ADMIN_API_KEY,
    learner,
    observer,
    admin,
    test,
    pypTest,
    incompleteTest,
    authoringFixture: env.QUESTION_BANK_SMOKE_AUTHORING_FIXTURE,
  };
}

async function readAuthoringFixture(filename) {
  if (!filename) return null;
  const fixture = JSON.parse(await readFile(filename, "utf8"));
  assert(
    typeof fixture.questionId === "string" ||
      Number.isSafeInteger(fixture.questionId),
    "Authoring fixture requires a questionId",
  );
  assert(
    Number.isSafeInteger(fixture.subtopicId) && fixture.subtopicId > 0,
    "Authoring fixture requires a positive internal subtopicId",
  );
  assert(
    typeof fixture.paper?.officialPaperId === "string" &&
      fixture.paper.officialPaperId.trim(),
    "Authoring fixture requires a paper with a stable officialPaperId",
  );
  return fixture;
}

const secretKeys = new Set([
  "correct",
  "correctOption",
  "correct_option",
  "correctAnswer",
  "correct_answer",
  "correctOptionId",
  "correct_option_id",
  "correctOptionIds",
  "answer",
  "answerKey",
  "answer_key",
  "isCorrect",
  "is_correct",
]);

function assertAnswerKeyPrivate(value) {
  if (value === null || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    assert(
      !secretKeys.has(key),
      `Attempt question exposed a restricted field (${key})`,
    );
    assertAnswerKeyPrivate(entry);
  }
}

export async function runQuestionBankSmoke(env = process.env, fetcher = fetch) {
  const config = smokeConfig(env);
  const authoring = await readAuthoringFixture(config.authoringFixture);
  async function call(
    path,
    {
      method = "GET",
      session,
      body,
      admin = false,
      statuses = [200],
      csrf = true,
    } = {},
  ) {
    const multipart = body instanceof FormData;
    const headers = {
      ...(!multipart && body !== undefined
        ? { "content-type": "application/json" }
        : {}),
      origin: config.requestOrigin,
      "x-client-app": admin ? "admin-web" : "student-web",
      ...(admin && config.adminApiKey
        ? { "x-admin-api-key": config.adminApiKey }
        : {}),
      ...(session
        ? {
            authorization: `Bearer ${session.token}`,
            ...(csrf ? { "x-csrf-token": session.csrfToken } : {}),
          }
        : {}),
    };
    const response = await fetcher(`${config.origin}${path}`, {
      method,
      headers,
      body: body === undefined || multipart ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    assert(
      statuses.includes(response.status),
      `${method} ${path} returned ${response.status}`,
    );
    return response.json();
  }

  async function login(user, admin = false) {
    const { data } = await call("/api/auth/login", {
      method: "POST",
      body: user,
      admin,
    });
    assert(
      data?.token && data?.refreshToken && data?.csrfToken,
      "Expected a complete fixture session",
    );
    return data;
  }

  const admin = await login(config.admin, true);
  const draft = encodeURIComponent(config.incompleteTest);
  await call(`/api/admin/tests/${draft}/publish`, {
    method: "POST",
    session: admin,
    admin: true,
    statuses: [400],
  });
  await call("/api/admin/tests/bulk-status", {
    method: "POST",
    body: { ids: [config.incompleteTest], status: "published" },
    session: admin,
    admin: true,
    statuses: [400],
  });
  if (authoring) {
    const path = `/api/admin/questions/${encodeURIComponent(authoring.questionId)}`;
    const session = { session: admin, admin: true };
    const { data: original } = await call(path, session);
    const oldSubtopicId = original.subtopicId ?? original.subtopic_id ?? null;
    assert.notEqual(
      String(oldSubtopicId),
      String(authoring.subtopicId),
      "Authoring fixture subtopic must differ from the question's current subtopic",
    );
    const imageAssetId = original.imageAssetId ?? original.image_asset_id;
    const putSubtopic = (subtopicId) => ({
      method: "PUT",
      ...session,
      body: { subtopicId, imageAssetId },
    });
    await call(path, {
      ...putSubtopic(authoring.subtopicId),
      csrf: false,
      statuses: [403],
    });
    await call(path, putSubtopic(authoring.subtopicId));
    try {
      const { data: saved } = await call(path, session);
      assert.equal(
        String(saved.subtopicId ?? saved.subtopic_id),
        String(authoring.subtopicId),
      );
      assert.deepEqual(
        saved.optionIds,
        original.optionIds,
        "Taxonomy edit must preserve option IDs",
      );
    } finally {
      await call(path, putSubtopic(oldSubtopicId));
    }

    const sendPaper = (phase) => {
      const body = new FormData();
      body.set(
        "file",
        new Blob([JSON.stringify(authoring.paper)], {
          type: "application/json",
        }),
        "question-bank-smoke.json",
      );
      body.set("strict", "true");
      return call(`/api/import/full-test/${phase}`, {
        method: "POST",
        ...session,
        body,
      });
    };
    assert.equal((await sendPaper("preview")).success, true);
    const firstImport = await sendPaper("import");
    const retry = await sendPaper("import");
    assert(
      firstImport.success && retry.success && firstImport.data?.testId,
      "Expected official-import fixture results",
    );
    assert.equal(
      retry.data.testId,
      firstImport.data.testId,
      "Exact retry must reuse the official test",
    );
    assert.equal(
      Number(retry.data.questionsCreated),
      0,
      "Exact retry must avoid duplicate questions",
    );
  }

  let learner = await login(config.learner);
  const observer = await login(config.observer);
  async function checkAttempt(test) {
    const base = `/api/tests/${encodeURIComponent(test)}`;
    const started = await call(`${base}/start`, {
      method: "POST",
      body: {},
      session: learner,
    });
    assert(
      started.data?.attemptId && started.data?.questionsPinned,
      "Disposable attempt should have pinned questions",
    );
    const id = encodeURIComponent(started.data.attemptId);
    const questionsUrl = `${base}/questions?attemptId=${id}`;
    const first = await call(questionsUrl, { session: learner });
    assert(
      first.questionsPinned && first.data?.length,
      "Expected frozen learner questions",
    );
    assertAnswerKeyPrivate(first.data);
    await call(questionsUrl, { session: observer, statuses: [403, 404] });

    const { data: renewed } = await call("/api/auth/refresh", {
      method: "POST",
      body: { refreshToken: learner.refreshToken },
      session: learner,
    });
    assert(
      renewed?.token && renewed?.csrfToken && renewed?.refreshToken,
      "Refresh must issue an access token and CSRF token",
    );
    const resumed = await call(`${base}/start`, {
      method: "POST",
      body: {},
      session: renewed,
    });
    assert.equal(
      resumed.data?.attemptId,
      started.data.attemptId,
      "Resume must keep the same attempt",
    );
    const second = await call(questionsUrl, { session: renewed });
    assert.deepEqual(
      second.data.map((question) => [
        question.id ?? question._id,
        question.optionIds,
      ]),
      first.data.map((question) => [
        question.id ?? question._id,
        question.optionIds,
      ]),
    );
    const submitted = await call(`${base}/submit`, {
      method: "PUT",
      session: renewed,
      body: { attemptId: started.data.attemptId, answers: [], timeSpent: 1 },
    });
    assert.equal(submitted.success, true);
    const review = await call(`${base}/result/${id}`, { session: renewed });
    assert(
      review.data?.questionsPinned &&
        review.data.questions?.length === first.data.length,
    );
    learner = renewed;
  }

  await checkAttempt(config.test);
  await checkAttempt(config.pypTest);
  return [
    "single and bulk incomplete publish rejected",
    ...(authoring
      ? [
          "CSRF check, question subtopic edit, import preview and retry verified",
        ]
      : []),
    "pinned attempt and ownership verified for standard tests and PYP",
    "refresh, resume, submit and review verified for standard tests and PYP",
  ];
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runQuestionBankSmoke()
    .then((checks) => {
      for (const check of checks) console.log(`PASS ${check}`);
    })
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
