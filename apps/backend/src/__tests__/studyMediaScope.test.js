import { describe, it, expect, jest } from "@jest/globals";
import { queryStudyMediaScope } from "../api/routes/study-media-scope.js";

describe("scoped Study media reads", () => {
  it("skips all database work when all scopes are empty", async () => {
    const query = jest.fn();
    expect(await queryStudyMediaScope({ pool: { query } }, [], [], [])).toEqual(
      {
        allVideos: [],
        allPdfs: [],
        allTests: [],
      },
    );
    expect(query).not.toHaveBeenCalled();
  });

  it("passes all scope aliases and independent row cap in three parameterized queries", async () => {
    const query = jest.fn(async () => ({
      rows: [
        {
          id: 10,
          scope_rank: 1,
          is_pro: true,
          video_url: "private",
        },
      ],
    }));
    const toCamel = jest.fn((row) => row);
    const result = await queryStudyMediaScope(
      { pool: { query }, toCamel },
      [5, "5", 6],
      [12, 13],
      [101],
      { limit: 7 },
    );
    expect(query).toHaveBeenCalledTimes(3);
    for (const [sql, bindings] of query.mock.calls) {
      expect(sql).toContain("WHERE is_active = true");
      expect(sql).toContain("NOT MATERIALIZED");
      expect(sql.match(/ORDER BY id LIMIT \$4/g)).toHaveLength(3);
      expect(sql).toContain("SELECT DISTINCT ON (id)");
      expect(sql).toContain("ORDER BY scope_rank, id");
      expect(bindings).toEqual([[5, "5", 6], [12, 13], [101], 7]);
    }
    expect(result.allVideos).toEqual([
      { id: 10, is_pro: true, video_url: "private" },
    ]);
    expect(toCamel).toHaveBeenCalledTimes(3);
  });

  it("falls back only for a failed resource and preserves first-link order, deduplication and cap", async () => {
    const query = jest.fn(async (sql) => {
      if (sql.includes("subject_videos")) throw new Error("schema drift");
      return { rows: [{ id: 99 }] };
    });
    const find = jest.fn(async (_collection, args) => {
      if (args.studyMaterialId) return [{ id: 10 }, { id: 20 }];
      if (args.chapterId) return [{ id: 5 }, { id: 10 }];
      throw new Error("legacy read unavailable");
    });
    const result = await queryStudyMediaScope(
      { pool: { query }, find, toCamel: (row) => row },
      [5],
      [12],
      [101],
      { limit: 2 },
    );
    expect(find).toHaveBeenCalledTimes(3);
    expect(find).toHaveBeenCalledWith(
      "subjectVideos",
      { studyMaterialId: { $in: [5] }, isActive: true },
      2,
    );
    expect(result.allVideos).toEqual([{ id: 10 }, { id: 20 }, { id: 5 }]);
    expect(result.allPdfs).toEqual([{ id: 99 }]);
    expect(result.allTests).toEqual([{ id: 99 }]);
  });
});
