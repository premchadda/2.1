import {
  testQuestionPlacementJoin,
  testQuestionPlacementFilter,
  testQuestionDisplayOrder,
  testQuestionNumber,
} from "../tests/questionPlacements.js";
import { BaseRepository } from "../../infrastructure/repository/base.repository.js";

export class QuestionRepository extends BaseRepository {
  constructor() {
    super("questions");
  }

  async findByTestId(testId) {
    return this.queryRaw(
      `SELECT q.*, tq.test_id, tq.section_id, ${testQuestionNumber} AS question_number,
              ${testQuestionDisplayOrder} AS order_index, COALESCE(tq.marks, q.marks) AS marks,
              COALESCE(tq.negative_marks, q.negative_marks) AS negative_marks, tq.marks AS junction_marks, tq.negative_marks AS junction_neg_marks
       FROM questions q ${testQuestionPlacementJoin}
       WHERE ${testQuestionPlacementFilter}
       ORDER BY ${testQuestionDisplayOrder} NULLS LAST, q.id`,
      [testId],
    );
  }

  async findOrphaned() {
    return this.find({ _orphaned: true, isActive: true });
  }

  async bulkInsert(questions, client = null) {
    if (client) {
      for (const q of questions) {
        const result = await client.query(
          `INSERT INTO questions (question_text, options, correct_answer, explanation, marks, negative_marks,
            difficulty, section, chapter_id, topic_id, question_number, is_active, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,NOW(),NOW()) RETURNING id`,
          [
            q.questionText || q.question_text,
            JSON.stringify(q.options),
            q.correctAnswer ?? q.correct_option,
            q.explanation,
            q.marks,
            q.negMarks ?? q.negative_marks,
            q.difficulty,
            q.section,
            q.chapterId || q.chapter_id,
            q.topicId || q.topic_id,
            q.questionNumber || q.question_number,
          ],
        );

        const testId = q.testId || q.test_id;
        if (testId) {
          await client.query(
            `INSERT INTO test_questions (test_id, question_id, order_index, question_number, section_id)
             VALUES ($1, $2, $3, $4, (
               SELECT id FROM test_sections WHERE id = $5 AND (test_id IS NULL OR test_id = $1)
             )) ON CONFLICT DO NOTHING`,
            [
              testId,
              result.rows[0].id,
              q.orderIndex ??
                q.order_index ??
                q.questionNumber ??
                q.question_number ??
                0,
              q.questionNumber ?? q.question_number ?? null,
              q.sectionId ?? q.section_id ?? null,
            ],
          );
        }
      }
      return questions.length;
    }

    let count = 0;
    for (const q of questions) {
      const inserted = await this.insert({
        questionText: q.questionText || q.question_text,
        options: q.options,
        correctAnswer: q.correctAnswer ?? q.correct_option,
        explanation: q.explanation,
        marks: q.marks,
        negativeMarks: q.negMarks ?? q.negative_marks,
        difficulty: q.difficulty,
        section: q.section,
        chapterId: q.chapterId || q.chapter_id,
        topicId: q.topicId || q.topic_id,
        questionNumber: q.questionNumber || q.question_number,
      });

      const testId = q.testId || q.test_id;
      if (testId) {
        await this.executeRaw(
          `INSERT INTO test_questions (test_id, question_id, order_index, question_number, section_id)
             VALUES ($1, $2, $3, $4, (
               SELECT id FROM test_sections WHERE id = $5 AND (test_id IS NULL OR test_id = $1)
             )) ON CONFLICT DO NOTHING`,
          [
            testId,
            inserted.id,
            q.orderIndex ??
              q.order_index ??
              q.questionNumber ??
              q.question_number ??
              0,
            q.questionNumber ?? q.question_number ?? null,
            q.sectionId ?? q.section_id ?? null,
          ],
        );
      }
      count++;
    }
    return count;
  }

  async getMaxQuestionNumber() {
    const row = await this.queryOneRaw(
      "SELECT COALESCE(MAX(question_number), 0) as max_num FROM questions WHERE is_active = true",
    );
    return row?.max_num || 0;
  }

  async updateTags(questionId, tagIds) {
    await this.executeRaw(
      "DELETE FROM question_tag_map WHERE question_id = $1",
      [questionId],
    );
    for (const tagId of tagIds) {
      await this.executeRaw(
        "INSERT INTO question_tag_map (question_id, tag_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [questionId, tagId],
      );
    }
  }
}
