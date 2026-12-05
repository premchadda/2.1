import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { runQuestionBankSmoke } from "./question-bank-release-smoke.mjs";

const env = {
  QUESTION_BANK_SMOKE_URL: "http://127.0.0.1:5001",
  QUESTION_BANK_SMOKE_TEST: "published-fixture",
  QUESTION_BANK_SMOKE_PYP_TEST: "pyp-fixture",
  QUESTION_BANK_SMOKE_INCOMPLETE_TEST: "31",
  QUESTION_BANK_SMOKE_ADMIN_EMAIL: "admin@example.invalid",
  QUESTION_BANK_SMOKE_ADMIN_PASSWORD: "fixture",
  QUESTION_BANK_SMOKE_LEARNER_EMAIL: "learner@example.invalid",
  QUESTION_BANK_SMOKE_LEARNER_PASSWORD: "fixture",
  QUESTION_BANK_SMOKE_OBSERVER_EMAIL: "observer@example.invalid",
  QUESTION_BANK_SMOKE_OBSERVER_PASSWORD: "fixture",
};

test("smoke checks authoring, the immutable import retry and both learner attempts", async (t) => {
  const scratchRoot = fileURLToPath(
    new URL("../../Dev Files/", import.meta.url),
  );
  await mkdir(scratchRoot, { recursive: true });
  const scratch = await mkdtemp(join(scratchRoot, "release-smoke-fixture-"));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const fixturePath = join(scratch, "authoring.json");
  await writeFile(
    fixturePath,
    JSON.stringify({
      questionId: 44,
      subtopicId: 22,
      paper: { officialPaperId: "synthetic-paper" },
    }),
  );
  const questions = [{ id: "question-1", optionIds: ["opt-a", "opt-b"] }];
  const result = (status, data) => Response.json(data, { status });
  const session = (name) => ({
    token: name,
    refreshToken: `${name}-refresh`,
    csrfToken: `${name}-csrf`,
  });
  const attempt = { attemptId: "attempt-1", questionsPinned: true };
  const calls = [];
  let subtopicId = null;
  let imports = 0;

  const fetcher = async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const { method, headers } = options;
    const token = headers.authorization?.slice("Bearer ".length);
    calls.push([method, pathname]);

    if (pathname === "/api/auth/login") {
      const role = JSON.parse(options.body).email.split("@")[0];
      return result(200, { data: session(role) });
    }
    if (pathname === "/api/admin/tests/31/publish") {
      assert.equal(token, "admin");
      return result(400, {});
    }
    if (pathname === "/api/admin/tests/bulk-status") {
      assert.equal(token, "admin");
      assert.deepEqual(JSON.parse(options.body), {
        ids: ["31"],
        status: "published",
      });
      return result(400, {});
    }
    if (pathname === "/api/admin/questions/44") {
      assert.equal(token, "admin");
      if (method === "PUT") {
        if (!headers["x-csrf-token"]) return result(403, {});
        const edit = JSON.parse(options.body);
        assert.equal(edit.imageAssetId, 78);
        subtopicId = edit.subtopicId;
      }
      return result(200, {
        data: { subtopicId, imageAssetId: 78, optionIds: ["one", "two"] },
      });
    }
    if (pathname.startsWith("/api/import/full-test/")) {
      assert.equal(token, "admin");
      assert.equal(headers["content-type"], undefined);
      assert.equal(options.body.get("strict"), "true");
      assert.equal(
        JSON.parse(await options.body.get("file").text()).officialPaperId,
        "synthetic-paper",
      );
      if (pathname.endsWith("/preview")) return result(200, { success: true });
      return result(200, {
        success: true,
        data: {
          testId: "imported-fixture",
          questionsCreated: imports++ === 0 ? 1 : 0,
        },
      });
    }
    if (pathname === "/api/auth/refresh") {
      assert.equal(JSON.parse(options.body).refreshToken, `${token}-refresh`);
      return result(200, { data: session("renewed") });
    }
    if (pathname.endsWith("/start")) return result(200, { data: attempt });
    if (pathname.endsWith("/questions")) {
      assert.equal(searchParams.get("attemptId"), attempt.attemptId);
      if (token === "observer") return result(404, {});
      return result(200, { questionsPinned: true, data: questions });
    }
    if (pathname.endsWith("/submit")) {
      assert.equal(token, "renewed");
      assert.equal(headers["x-csrf-token"], "renewed-csrf");
      assert.equal(JSON.parse(options.body).attemptId, attempt.attemptId);
      return result(200, { success: true });
    }
    if (pathname.endsWith("/result/attempt-1")) {
      return result(200, { data: { questionsPinned: true, questions } });
    }
    throw new Error("Unexpected fixture request");
  };

  assert.equal(
    (
      await runQuestionBankSmoke(
        { ...env, QUESTION_BANK_SMOKE_AUTHORING_FIXTURE: fixturePath },
        fetcher,
      )
    ).length,
    4,
  );
  assert.equal(subtopicId, null);
  assert.equal(imports, 2);
  assert.equal(calls.filter(([, path]) => path.endsWith("/start")).length, 4);
  assert.ok(calls.some(([, path]) => path === "/api/tests/pyp-fixture/start"));
});

test("smoke rejects a remote target unless explicitly configured as a staging fixture", async () => {
  await assert.rejects(
    runQuestionBankSmoke(
      { ...env, QUESTION_BANK_SMOKE_URL: "https://fixture.example.invalid" },
      () => assert.fail("No request should be sent"),
    ),
    /QUESTION_BANK_SMOKE_TARGET=staging/,
  );
});
