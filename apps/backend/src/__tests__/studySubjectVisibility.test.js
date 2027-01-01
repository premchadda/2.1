import {
  jest,
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
} from "@jest/globals";
import express from "express";
import http from "http";

/**
 * Regression coverage for tracker issue #89.
 *
 * Public study detail endpoints resolve a numeric id through
 * findEntityByIdentifier, which has no lifecycle filter of its own. The route
 * must reject inactive / soft-deleted subjects (and study materials whose
 * linked subject is inactive) after resolution instead of serving their
 * hierarchy.
 */

const mockFind = jest.fn();
const mockFindById = jest.fn();
const mockFindOne = jest.fn();
const mockFindByPublicId = jest.fn();
const mockPoolQuery = jest.fn();

const mockPool = { query: (...args) => mockPoolQuery(...args) };

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: mockPool,
    dbHelpers: {
      find: (...args) => mockFind(...args),
      findById: (...args) => mockFindById(...args),
      findOne: (...args) => mockFindOne(...args),
      findByPublicId: (...args) => mockFindByPublicId(...args),
      isValidPublicId: () => false,
      getTableName: (collection) => collection,
      toCamel: (row) => row,
      pool: mockPool,
    },
  }),
);

jest.unstable_mockModule("../middleware/responseCache.middleware.js", () => ({
  responseCache: () => (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../middleware/auth.middleware.js", () => ({
  optionalAuth: (_req, _res, next) => next(),
}));

jest.unstable_mockModule("../services/EntitlementService.js", () => ({
  EntitlementService: { isPro: () => false },
}));

let resetStudyCache;
jest.unstable_mockModule("../utils/cache.js", () => ({
  registerStudyCacheReset: (callback) => {
    resetStudyCache = callback;
  },
  invalidateStudyCaches: jest.fn(),
}));

const { default: studyRoutes } = await import("../api/routes/study.js");

let server;
let base;

const startServer = async () => {
  const app = express();
  app.use(express.json());
  app.use("/api/study", studyRoutes);
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  base = `http://127.0.0.1:${server.address().port}/api/study`;
};

beforeEach(async () => {
  jest.clearAllMocks();
  resetStudyCache();
  mockFind.mockResolvedValue([]);
  mockFindOne.mockResolvedValue(null);
  mockFindByPublicId.mockResolvedValue(null);
  mockFindById.mockResolvedValue(null);
  mockPoolQuery.mockResolvedValue({ rows: [] });
  await startServer();
});

afterEach(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  server = null;
});

describe("public study detail subject visibility (#89)", () => {
  it("404s an inactive subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Inactive Subject", is_active: false }
        : null,
    );

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(404);
  });

  it("404s a soft-deleted subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Deleted Subject", is_active: true, is_deleted: true }
        : null,
    );

    const response = await fetch(`${base}/5/chapters`);
    expect(response.status).toBe(404);
  });

  it("404s a study material whose linked subject is inactive", async () => {
    mockFindById.mockImplementation(async (collection, id) => {
      if (collection === "studyMaterials" && Number(id) === 5) {
        return { id: 5, title: "Material", isActive: true, subject_id: 9 };
      }
      if (collection === "subjects" && Number(id) === 9) {
        return { id: 9, name: "Inactive Subject", is_active: false };
      }
      return null;
    });

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(404);
  });

  it("still serves an active subject addressed by numeric id", async () => {
    mockFindById.mockImplementation(async (collection, id) =>
      collection === "subjects" && Number(id) === 5
        ? { id: 5, name: "Math", slug: "math", isActive: true }
        : null,
    );

    const response = await fetch(`${base}/5`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.data.id).toBe(5);
  });
});

it("lists canonical subjects once without dropping chapters from a legacy GK collection", async () => {
  mockFind.mockImplementation(
    async (collection) =>
      ({
        subjects: [
          {
            id: 4,
            name: "History",
            slug: "history",
            subject_group: "General Knowledge",
          },
          {
            id: 8,
            name: "Physics",
            slug: "physics",
            subject_group: "General Science",
          },
          { id: 169, name: "General Awareness", slug: "general-awareness" },
          { id: 173, name: "Logical Reasoning", slug: "logical-reasoning" },
          { id: 177, name: "General Knowledge", slug: "gk" },
        ],
        studyMaterials: [
          { id: 4, subject_id: 177, title: "General Knowledge", slug: "gk" },
        ],
      })[collection] || [],
  );
  mockPoolQuery.mockImplementation(async (sql) => {
    // Production subject_videos links through material/chapter/topic only.
    // Simulate PostgreSQL rejecting a nonexistent projected column.
    if (sql.includes("UNION ALL") && sql.includes("FROM subject_videos")) {
      if (/\bsubject_id\b/.test(sql)) {
        throw Object.assign(new Error("column subject_id does not exist"), {
          code: "42703",
        });
      }
      return {
        rows: [
          {
            media_kind: "video",
            id: 1,
            chapter_id: 101,
            study_material_id: null,
          },
          {
            media_kind: "video",
            id: 2,
            topic_id: 1001,
            study_material_id: null,
          },
          {
            media_kind: "video",
            id: 3,
            chapter_id: 102,
            study_material_id: null,
          },
          {
            media_kind: "pdf",
            id: 1,
            chapter_id: 101,
            study_material_id: null,
          },
          {
            media_kind: "test",
            id: 1,
            topic_id: 1001,
            study_material_id: null,
          },
        ],
      };
    }
    if (sql.includes("FROM subject_chapters")) {
      return {
        rows: [
          { id: 101, topic_ids: [1001], subject_id: 4, study_material_id: 4 },
          { id: 102, topic_ids: [], subject_id: 8, study_material_id: 4 },
        ],
      };
    }
    return { rows: [] };
  });
  const response = await fetch(base);
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(mockPoolQuery).toHaveBeenCalledTimes(2);
  expect(mockPoolQuery).toHaveBeenCalledWith(
    expect.stringContaining("LEFT JOIN subject_topics"),
    [[4, 8, 169, 173, 177], [4]],
  );
  expect(
    data.map(
      ({ title, subjectGroup, chapters, topics, videos, pdf, tests }) => [
        title,
        subjectGroup,
        chapters,
        topics,
        videos,
        pdf,
        tests,
      ],
    ),
  ).toEqual([
    ["History", "General Knowledge", 1, 1, 2, 1, 1],
    ["Physics", "General Science", 1, 0, 1, 0, 0],
  ]);
});

it("preserves standalone notes and redacts Pro content", async () => {
  mockFind.mockImplementation(async (collection) =>
    collection === "studyMaterials"
      ? [
          {
            id: 55,
            title: "Premium notes",
            slug: "premium-notes",
            isPro: true,
            content: "paid",
            topics: 8,
          },
        ]
      : [],
  );
  mockPoolQuery.mockImplementation(async (sql) => ({
    rows: sql.includes("FROM subject_videos")
      ? [{ media_kind: "video", id: 7, study_material_id: 55 }]
      : [],
  }));
  const response = await fetch(base);
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data).toHaveLength(1);
  expect(data[0]).toMatchObject({
    id: 55,
    isStandalone: true,
    isPro: true,
    isLocked: true,
    content: null,
    videos: 1,
    topics: 8,
  });
  expect(mockPoolQuery).toHaveBeenCalledWith(
    expect.stringContaining("LEFT JOIN subject_topics"),
    [[], [55]],
  );
  const cached = await (await fetch(base)).json();
  expect(cached.data).toEqual(data);
  expect(mockPoolQuery).toHaveBeenCalledTimes(2);
});

it("skips hierarchy reads for an empty visible catalog", async () => {
  const response = await fetch(base);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ success: true, count: 0, data: [] });
  expect(mockPoolQuery).toHaveBeenCalledTimes(1);
});

it("does not cache a failed hierarchy read as an empty successful catalog", async () => {
  mockFind.mockImplementation(async (collection) =>
    collection === "subjects"
      ? [{ id: 7, name: "English", slug: "english" }]
      : [],
  );
  mockPoolQuery
    .mockResolvedValueOnce({ rows: [] })
    .mockRejectedValueOnce(new Error("temporary hierarchy failure"))
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ id: 77, subject_id: 7, topic_ids: [701] }],
    });
  const failed = await fetch(base);
  expect(failed.status).toBe(500);
  const recovered = await fetch(base);
  expect(recovered.status).toBe(200);
  expect((await recovered.json()).data[0]).toMatchObject({
    title: "English",
    chapters: 1,
    topics: 1,
  });
  expect(mockPoolQuery).toHaveBeenCalledTimes(4);
});

it("returns one enriched chapter and preserves ordered sibling navigation in the compact view", async () => {
  mockFindById.mockImplementation(async (collection, id) =>
    collection === "subjects" && Number(id) === 5
      ? { id: 5, name: "Math", slug: "math", isActive: true }
      : null,
  );
  mockFind.mockImplementation(async (collection, query) => {
    if (collection === "chapters" && query.subjectId === 5)
      return [
        { id: 11, title: "First", slug: "first", orderIndex: 1 },
        { id: 12, title: "Second", slug: "second", orderIndex: 2 },
      ];
    if (collection === "topics")
      return [
        { id: 101, chapterId: 11, name: "Intro" },
        { id: 102, chapterId: 12, name: "Advanced" },
      ];
    return [];
  });
  mockPoolQuery.mockImplementation(async (sql) => ({
    rows: sql.includes("type_maps AS")
      ? [
          {
            kind: "types",
            data: {
              units: { id: 23 },
              chapters: { id: 23, title: 25, slug: 25, orderIndex: 23 },
              topics: { id: 23, chapterId: 23, name: 25 },
            },
          },
          {
            kind: "chapters",
            data: { id: 11, title: "First", slug: "first", orderIndex: 1 },
          },
          {
            kind: "chapters",
            data: { id: 12, title: "Second", slug: "second", orderIndex: 2 },
          },
          { kind: "topics", data: { id: 101, chapterId: 11, name: "Intro" } },
          {
            kind: "topics",
            data: { id: 102, chapterId: 12, name: "Advanced" },
          },
        ]
      : sql.includes("FROM subject_videos WHERE is_active")
        ? [
            {
              id: 50,
              chapterId: 12,
              isPro: true,
              videoUrl: "https://example.test/pro.mp4",
              scope_rank: 1,
            },
            {
              id: 51,
              isPro: false,
              videoUrl: "https://example.test/extra.mp4",
              scope_rank: 1,
            },
          ]
        : [],
  }));
  const full = (await (await fetch(`${base}/5`)).json()).data;
  const references = (
    await (await fetch(`${base}/5?hierarchy=references`)).json()
  ).data;
  expect(references.hierarchyEncoding).toBe("chapter-index-v1");
  expect(references.parts).toBeUndefined();
  expect(references.chapters).toEqual(full.chapters);
  const decodedUnits = references.units.map(({ chapterIndexes, ...unit }) => ({
    ...unit,
    chapters: chapterIndexes.map((index) => references.chapters[index]),
  }));
  const { hierarchyEncoding, units, ...rest } = references;
  expect({
    ...rest,
    units: decodedUnits,
    parts: [{ id: "main", name: null, units: decodedUnits }],
  }).toEqual(full);
  expect(JSON.stringify(references).length).toBeLessThan(
    JSON.stringify(full).length,
  );
  const compact = (await (await fetch(`${base}/5?chapter=second`)).json()).data;
  expect(compact.chapters.map((chapter) => chapter.id)).toEqual([
    11,
    12,
    "general",
  ]);
  expect(compact.chapters[1]).toEqual(full.chapters[1]);
  expect(compact.chapters[1].videosList[0]).toMatchObject({
    isLocked: true,
    videoUrl: null,
  });
  expect(compact.chapters[0].topics).toBeUndefined();
  expect(compact.chapters[2].videosList).toBeUndefined();
  expect(compact.parts).toBeUndefined();
  const extra = (await (await fetch(`${base}/5?chapter=general`)).json()).data;
  expect(extra.chapters[2]).toEqual(full.chapters[2]);
  expect(
    mockFind.mock.calls.some(([collection]) =>
      ["units", "chapters", "topics"].includes(collection),
    ),
  ).toBe(false);
});

it("passes only the selected video subject to the hierarchy query and still redacts Pro URLs", async () => {
  mockPoolQuery.mockResolvedValue({
    rows: [
      {
        data: [
          {
            id: 5,
            slug: "math",
            chapters: [
              {
                id: 11,
                videos: [
                  {
                    id: 50,
                    isPro: true,
                    videoUrl: "https://example.test/paid.mp4",
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  });
  const response = await fetch(`${base}/videos/hierarchical?subject=math`);
  expect(response.status).toBe(200);
  expect(mockPoolQuery).toHaveBeenCalledWith(
    expect.stringContaining("active_subjects"),
    ["math"],
  );
  const { data } = await response.json();
  expect(data[0].chapters[0].videos[0]).toMatchObject({
    isLocked: true,
    videoUrl: null,
  });
});

it("returns canonical same-origin PDF links while retaining Pro redaction", async () => {
  mockFindById.mockImplementation(async (collection, id) =>
    collection === "subjects" && Number(id) === 5
      ? { id: 5, name: "Reasoning", slug: "reasoning", isActive: true }
      : null,
  );
  mockPoolQuery.mockImplementation(async (sql) => ({
    rows: sql.includes("FROM subject_pdfs WHERE is_active")
      ? [
          {
            id: 71,
            studyMaterialId: 5,
            isPro: false,
            pdf_url:
              "http://localhost:5001/uploads/pdfs/fixture%20notes.pdf?v=1#page=2",
          },
          {
            id: 72,
            studyMaterialId: 5,
            isPro: true,
            pdfUrl: "http://127.0.0.1:5001/uploads/pdfs/paid.pdf",
          },
          {
            id: 73,
            studyMaterialId: 5,
            isPro: false,
            pdfUrl: "https://cdn.example.test/notes.pdf?sig=unchanged",
          },
          {
            id: 74,
            studyMaterialId: 5,
            isPro: false,
            pdfUrl: "http://localhost:5001/api/private.pdf",
          },
          {
            id: 75,
            studyMaterialId: 5,
            isPro: false,
            pdf_url: "http://localhost:5001/uploads/pdfs/%2e%2e/private.pdf",
          },
        ]
      : [],
  }));
  const response = await fetch(`${base}/5`);
  expect(response.status).toBe(200);
  const body = await response.json();
  const byId = Object.fromEntries(
    body.data.pdfsList.map((pdf) => [pdf.id, pdf]),
  );
  const normalized = "/uploads/pdfs/fixture%20notes.pdf?v=1#page=2";
  expect(byId[71]).toMatchObject({
    pdfUrl: normalized,
    pdf_url: normalized,
    url: normalized,
    isLocked: false,
  });
  expect(byId[72]).toMatchObject({
    pdfUrl: null,
    pdf_url: null,
    url: null,
    isLocked: true,
  });
  expect(byId[73].pdfUrl).toBe(
    "https://cdn.example.test/notes.pdf?sig=unchanged",
  );
  expect(byId[74].pdfUrl).toBe("");
  expect(byId[75].pdfUrl).toBe("");
});
