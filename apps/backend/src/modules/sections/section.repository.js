import { activeQuestionPlacementSql } from "../tests/questionPlacements.js";
import { BaseRepository } from "../../infrastructure/repository/base.repository.js";

export class SectionRepository extends BaseRepository {
  constructor() {
    super("test_sections");
  }

  async findByTestId(testId) {
    return this.queryRaw(
      `SELECT ts.*,
              (SELECT COUNT(*)::int FROM questions q
               JOIN test_questions tq ON q.id = tq.question_id
               WHERE tq.section_id = ts.id AND tq.test_id = $1 AND q.is_active = true AND NOT COALESCE(q.is_deleted, false) AND ${activeQuestionPlacementSql()}) as question_count
       FROM test_sections ts
       WHERE (ts.test_id = $1 OR ts.test_id IS NULL)
         AND COALESCE(ts.is_active, true) AND NOT COALESCE(ts.is_deleted, false)
       ORDER BY ts.display_order, ts.id`,
      [testId],
    );
  }

  async moveToTrash(id, userId) {
    const [section] = await this.queryRaw(
      `UPDATE test_sections
       SET is_active = false, is_deleted = true, deleted_at = NOW(), deleted_by = $2
       WHERE id = $1 AND NOT COALESCE(is_deleted, false)
       RETURNING *`,
      [id, userId ?? null],
    );
    return section ?? null;
  }

  async restoreFromTrash(id) {
    const [section] = await this.queryRaw(
      `UPDATE test_sections
       SET is_active = true, is_deleted = false, deleted_at = NULL, deleted_by = NULL
       WHERE id = $1 AND is_deleted = true
       RETURNING *`,
      [id],
    );
    return section ?? null;
  }

  async linkToTest(sectionId, testId) {
    await this.executeRaw(
      "UPDATE test_sections SET test_id = $1 WHERE id = $2",
      [testId, sectionId],
    );
  }

  async unlinkFromTest(testId) {
    await this.executeRaw(
      "UPDATE test_sections SET test_id = NULL WHERE test_id = $1",
      [testId],
    );
  }

  async bulkLinkToTest(sectionIds, testId) {
    if (sectionIds.length > 0) {
      await this.executeRaw(
        "UPDATE test_sections SET test_id = $1 WHERE id = ANY($2::int[])",
        [testId, sectionIds],
      );
    }
  }
}
