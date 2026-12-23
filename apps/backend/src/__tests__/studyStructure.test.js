import { describe, it, expect, jest } from "@jest/globals";
import pg from "pg";
import { queryStudyStructure } from "../api/routes/study-structure.js";

const typeMaps = {
  units: { id: 23, created_at: 1114, deleted_at: 1184 },
  chapters: { id: 23, stage_ids: 1007, description: 25 },
  topics: { id: 23, chapter_id: 23, related_chapters: 3802 },
};
const rows = [
  { kind: "types", data: typeMaps },
  {
    kind: "units",
    data: {
      id: 1,
      created_at: "2026-12-23T13:40:00.123456",
      deleted_at: "2026-12-23T13:40:00.123456+05:30",
    },
  },
  {
    kind: "chapters",
    data: { id: 5, stage_ids: [2, null], description: "विवरण" },
  },
  {
    kind: "topics",
    data: { id: 10, chapter_id: 5, related_chapters: [1, { id: 2 }] },
  },
];
const camel = (row) => ({ ...row, _id: row.id });

describe("one-round-trip Study structure", () => {
  it("preserves native pg dates, arrays, JSON, shape and chapter ids", async () => {
    const query = jest.fn().mockResolvedValue({ rows });
    const result = await queryStudyStructure(
      { pool: { query }, toCamel: camel },
      { id: 5, studyMaterialId: 9 },
      { limit: 7 },
    );
    expect(query).toHaveBeenCalledTimes(1);
    const [[sql, params]] = query.mock.calls;
    expect(params).toEqual([5, 9, 7]);
    expect(sql).toContain("chapter_id IN (SELECT id FROM active_chapters)");
    expect(sql.match(/ORDER BY id LIMIT \$3/g)).toHaveLength(4);
    expect(result).toEqual({
      units: [
        {
          ...rows[1].data,
          _id: 1,
          created_at: pg.types.getTypeParser(1114)(
            "2026-12-23 13:40:00.123456",
          ),
          deleted_at: pg.types.getTypeParser(1184)(
            "2026-12-23 13:40:00.123456+05:30",
          ),
        },
      ],
      chapters: [camel(rows[2].data)],
      topics: [camel(rows[3].data)],
      chapterIdCandidates: [5],
    });
  });

  it("does not interpret a standalone material id as a subject id", async () => {
    const query = jest
      .fn()
      .mockResolvedValue({ rows: [{ kind: "types", data: typeMaps }] });
    const db = { pool: { query }, toCamel: camel };
    expect(
      await queryStudyStructure(db, {
        id: 5,
        studyMaterialId: 5,
        isStandaloneStudyMaterial: true,
      }),
    ).toEqual({
      units: [],
      chapters: [],
      topics: [],
      chapterIdCandidates: [],
    });
    expect(query.mock.calls[0][1].slice(0, 2)).toEqual([null, 5]);
    query.mockClear();
    await queryStudyStructure(db, { id: 5, isStandaloneStudyMaterial: true });
    expect(query).not.toHaveBeenCalled();
  });

  it("falls back on unknown types instead of losing numeric precision", async () => {
    const query = jest.fn().mockResolvedValue({
      rows: [
        {
          kind: "types",
          data: {
            ...typeMaps,
            topics: { ...typeMaps.topics, numeric_value: 1700 },
          },
        },
      ],
    });
    const find = jest.fn(async (kind, params) => {
      if (kind === "units") return [{ id: 1, isDeleted: true }, { id: 2 }];
      if (kind === "chapters" && params.subjectId != null)
        return [
          { id: 4, isDeleted: true },
          { id: 5, _id: 5 },
        ];
      if (kind === "chapters") return [{ id: 5 }, { id: 6 }];
      if (kind === "topics")
        return [
          { id: 10, chapterId: 6, numericValue: "9007199254740993.123" },
          { id: 11, is_deleted: true },
        ];
      return [];
    });
    const result = await queryStudyStructure(
      { pool: { query }, find, toCamel: camel },
      { id: 5, studyMaterialId: 9 },
      { limit: 7 },
    );
    expect(result.units).toEqual([{ id: 2 }]);
    expect(result.chapters).toEqual([{ id: 5, _id: 5 }, { id: 6 }]);
    expect(result.topics).toEqual([
      { id: 10, chapterId: 6, numericValue: "9007199254740993.123" },
    ]);
    expect(find).toHaveBeenCalledWith(
      "topics",
      { chapterId: { $in: [5, 6] }, isActive: true },
      7,
    );
  });
});
