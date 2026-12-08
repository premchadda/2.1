import {
  listActiveQuestionPlacements,
  appendTestQuestionPlacements,
  updateQuestionPlacementLinks,
  syncTestPlacementStats,
  testQuestionPlacementJoin,
  testQuestionPlacementFilter,
  testQuestionDisplayOrder,
} from "../tests/questionPlacements.js";
import { QuestionRepository } from "./question.repository.js";
import { createSchema } from "../../middleware/validation/inputValidation.js";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";

const repo = new QuestionRepository();

const createVersionForQuestion = async (
  questionId,
  data,
  versionNumber,
  snapshotType = "admin_edit",
  userId = null,
  changeSummary = null,
  client = null,
) => {
  const values = {
    questionId,
    versionNumber,
    text: data.questionText || data.question_text || data.text || "",
    options: data.options || [],
    correctAnswer:
      data.correctAnswer ??
      data.correctOption ??
      data.correct_option ??
      data.correct_answer ??
      data.correct_option_id ??
      data.correctOptionId ??
      data.correct ??
      data.answer ??
      0,
    explanation: data.explanation ?? null,
    marks: data.marks ?? 1,
    negativeMarks: data.negativeMarks ?? data.negative_marks ?? 0,
    difficulty: data.difficulty ?? "medium",
    questionType:
      data.questionType ?? data.question_type ?? data.type ?? "single_correct",
    isCurrent: true,
    snapshotType,
    changeSummary,
    changedBy: userId,
    createdAt: new Date().toISOString(),
  };
  if (client) await dbHelpers.insertOne("questionVersions", values, client);
  else await dbHelpers.insertOne("questionVersions", values);
};

export const questionSchema = createSchema()
  .field("question_text", {
    type: "string",
    required: true,
    minLength: 5,
    maxLength: 5000,
  })
  .field("questionText", {
    type: "string",
    required: false,
    minLength: 5,
    maxLength: 5000,
  })
  .field("options", { type: "array", required: true, minLength: 2 })
  .field("correct_option", { type: "integer", required: false, min: 0 })
  .field("correctOption", { type: "integer", required: false, min: 0 })
  .field("correct_answer", { type: "any", required: false })
  .field("correctAnswer", { type: "any", required: false })
  .field("type", {
    type: "string",
    required: false,
    enum: ["mcq", "msq", "numerical", "descriptive"],
  })
  .field("difficulty", {
    type: "string",
    required: false,
    enum: ["easy", "medium", "hard", "Easy", "Medium", "Hard"],
  })
  .field("marks", { type: "integer", required: false, min: 0 })
  .field("negative_marks", { type: "integer", required: false, min: 0 })
  .field("explanation", { type: "string", required: false, maxLength: 5000 });

export const questionService = {
  async list(query = {}) {
    if (query.testId ?? query.test_id)
      return repo.findByTestId(query.testId ?? query.test_id);
    return repo.findActive(query);
  },

  async getById(id) {
    return repo.findById(id);
  },

  async getByTestId(testId) {
    return repo.findByTestId(testId);
  },

  async create(data) {
    const maxNum = await repo.getMaxQuestionNumber();
    const payload = {
      questionText: data.questionText || data.question_text,
      options: data.options,
      correctAnswer:
        data.correctAnswer ??
        data.correctOption ??
        data.correct_option ??
        data.correct_answer ??
        data.correct_option_id ??
        data.correctOptionId ??
        data.correct ??
        data.answer ??
        0,
      explanation: data.explanation,
      marks: data.marks,
      negMarks: data.negativeMarks ?? data.negative_marks,
      difficulty: data.difficulty || "medium",
      testId: data.testId || data.test_id,
      section: data.section,
      chapterId: data.chapterId || data.chapter_id,
      topicId: data.topicId || data.topic_id,
      questionNumber: data.questionNumber || data.question_number || maxNum + 1,
      isActive: true,
    };

    const save = async (client = null) => {
      if (payload.testId)
        await client.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [
          payload.testId,
        ]);
      const question = client
        ? await repo.insert(payload, client)
        : await repo.insert(payload);
      if (question?.id) {
        await createVersionForQuestion(
          question.id,
          payload,
          1,
          "admin_edit",
          data.createdBy || null,
          "Initial version",
          client,
        );
      }
      if (payload.testId) {
        await appendTestQuestionPlacements(
          client,
          payload.testId,
          [question.id],
          data.sectionId ?? data.section_id ?? null,
        );
        await syncTestPlacementStats(client, payload.testId);
      }
      return question;
    };
    const question = payload.testId
      ? await dbHelpers.withTransaction(save)
      : await save();

    if (data.tagIds) {
      await repo.updateTags(question.id, data.tagIds);
    }

    return question;
  },

  async update(id, data) {
    const existing = await repo.findById(id);
    if (!existing) return null;

    const payload = {};
    for (const [key, value] of Object.entries(data)) {
      if (value !== undefined) {
        payload[key] = value;
      }
    }

    const hasPlacement =
      Object.hasOwn(payload, "testId") || Object.hasOwn(payload, "test_id");
    const updated = await dbHelpers.withTransaction(async (client) => {
      const updated = await dbHelpers.updateById(
        "questions",
        id,
        payload,
        client,
      );
      if (!updated) return null;
      const questionId = updated.id ?? updated._id;
      const placements = await listActiveQuestionPlacements(client, questionId);
      const affected = hasPlacement
        ? await updateQuestionPlacementLinks(
            client,
            questionId,
            placements,
            updated.testId ?? updated.test_id ?? null,
            data.placementSourceTestId ?? data.placement_source_test_id,
          )
        : placements.map(({ test_id }) => test_id);
      for (const testId of affected)
        await syncTestPlacementStats(client, testId);
      return updated;
    });
    if (!updated) return null;

    const existingVersion = await dbHelpers.findOne("questionVersions", {
      questionId: id,
      isCurrent: true,
    });
    if (existingVersion) {
      await dbHelpers.updateById(
        "questionVersions",
        existingVersion.id || existingVersion._id,
        { isCurrent: false },
      );
    }
    const nextVersion = (existingVersion?.versionNumber ?? 0) + 1;
    await createVersionForQuestion(
      id,
      { ...existing, ...payload },
      nextVersion,
      "admin_edit",
      data.updatedBy || null,
      "Edited",
    );

    if (data.tagIds) {
      await repo.updateTags(id, data.tagIds);
    }

    return updated;
  },

  async remove(id) {
    const existing = await repo.findById(id);
    if (!existing) return null;

    return dbHelpers.withTransaction(async (client) => {
      const deleted = await dbHelpers.softDelete("questions", id, null, client);
      if (!deleted) return null;
      const placements = await listActiveQuestionPlacements(
        client,
        deleted.id ?? deleted._id,
      );
      for (const { test_id: testId } of placements)
        await syncTestPlacementStats(client, testId);
      return deleted;
    });
  },

  async bulkUpload(questions, testId = null) {
    const prepared = questions.map((q, i) => ({
      ...q,
      testId: q.testId || q.test_id || testId,
      questionNumber: q.questionNumber || q.question_number || i + 1,
    }));
    return repo.bulkInsert(prepared);
  },

  async restore(id) {
    return repo.db.restoreFromTrash(id);
  },

  async reorder(questionId, fromPosition, toPosition) {
    const question = await repo.findById(questionId);
    if (!question) return null;
    return dbHelpers.withTransaction(async (client) => {
      const placements = await listActiveQuestionPlacements(
        client,
        question.id ?? question._id,
      );
      if (placements.length !== 1)
        return { error: "A single test placement is required" };
      const testId = placements[0].test_id;
      await client.query("SELECT id FROM tests WHERE id = $1 FOR UPDATE", [
        testId,
      ]);
      const { rows } = await client.query(
        `SELECT q.id FROM questions q ${testQuestionPlacementJoin}
         WHERE ${testQuestionPlacementFilter}
         ORDER BY ${testQuestionDisplayOrder} NULLS LAST, q.id`,
        [testId],
      );
      if (
        !Number.isInteger(fromPosition) ||
        !Number.isInteger(toPosition) ||
        fromPosition < 0 ||
        toPosition < 0 ||
        toPosition >= rows.length ||
        String(rows[fromPosition]?.id) !== String(question.id ?? question._id)
      )
        return { error: "Invalid question order" };

      const ids = rows.map(({ id }) => id);
      ids.splice(toPosition, 0, ids.splice(fromPosition, 1)[0]);
      await client.query(
        `UPDATE test_questions tq
         SET order_index = ordered.position, question_number = ordered.position
         FROM unnest($2::int[]) WITH ORDINALITY ordered(question_id, position)
         WHERE tq.test_id = $1 AND tq.question_id = ordered.question_id`,
        [testId, ids],
      );
      return true;
    });
  },
};
