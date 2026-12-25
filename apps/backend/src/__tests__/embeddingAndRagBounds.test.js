import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { truncateEmbeddingInput } from "../modules/ai/embeddingInput.js";
import {
  iterateChunkRanges,
  RAG_INSERT_BATCH_SIZE,
  RAG_MAX_CHUNK_BYTES,
  RAG_MAX_DOCUMENT_BYTES,
} from "../modules/ai/ragChunking.js";

const connect = jest.fn();
const query = jest.fn();
const getRequestIdentity = jest.fn();
jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { connect, query },
  }),
);
jest.unstable_mockModule("../../config/database-replicas.js", () => ({
  getRequestIdentity,
}));

const { ragService } = await import("../modules/ai/rag.service.js");
const { pdfProcessor } = await import("../modules/ai/pdfProcessor.js");

const originalFlag = process.env.ENABLE_PDF_INGESTION;
beforeEach(() => {
  connect.mockReset();
  query.mockReset();
  getRequestIdentity.mockReturnValue({ userId: "1", isAdmin: "true" });
  process.env.ENABLE_PDF_INGESTION = "true";
});
afterEach(() => {
  jest.restoreAllMocks();
  if (originalFlag === undefined) delete process.env.ENABLE_PDF_INGESTION;
  else process.env.ENABLE_PDF_INGESTION = originalFlag;
});

const mixedText =
  "Unit १: हिन्दी भाषा, क्षत्रिय गणित, English. 👩🏽‍💻 ".repeat(7000) + "End of book!";

// Simulate transactional visibility and rollback; no actual DB or provider.
function transactionalMock(rows, { failBatch, code, failCommit = false } = {}) {
  let replacement;
  let deletedName;
  let batch = 0;
  const release = jest.fn();
  const query = jest.fn(async (sql, params = []) => {
    if (sql === "BEGIN") {
      replacement = [];
    } else if (sql.startsWith("DELETE FROM document_chunks")) {
      deletedName = params[0];
    } else if (sql.includes("INSERT INTO document_chunks")) {
      if (++batch === failBatch)
        throw Object.assign(new Error("injected failure"), { code });
      for (let n = 0; n < params.length; n += 3) {
        replacement.push({
          name: params[n],
          index: params[n + 1],
          content: params[n + 2],
        });
      }
      expect(rows[0]?.content).toBe("previous version");
    } else if (sql === "COMMIT") {
      if (failCommit)
        throw Object.assign(new Error("ambiguous commit"), { code: "40001" });
      rows.splice(
        0,
        rows.length,
        ...rows.filter((r) => r.name !== deletedName),
        ...replacement,
      );
    } else if (sql === "ROLLBACK") {
      replacement = undefined;
    }
    return { rows: [] };
  });
  return { query, release };
}

describe("embedding and RAG input bounds", () => {
  it("caps Hindi input by UTF-8 bytes instead of UTF-16 length", () => {
    const input = "हिन्दी".repeat(4000);
    const truncated = truncateEmbeddingInput(input);
    expect(Buffer.byteLength(truncated, "utf8")).toBeLessThanOrEqual(8000);
    expect(Buffer.byteLength(truncated, "utf8")).toBeGreaterThanOrEqual(7997);
    expect(input.startsWith(truncated)).toBe(true);
  });
  it("does not split a supplementary Unicode character", () => {
    expect(truncateEmbeddingInput("abc😀z", 6)).toBe("abc");
    expect(truncateEmbeddingInput("abc😀z", 7)).toBe("abc😀");
    expect(truncateEmbeddingInput("small")).toBe("small");
  });
  it("indexes all chunks at an explicit test limit, including the tail", () => {
    expect(ragService.chunkText("abcdefgh", 4, 2, 3)).toEqual([
      "abcd",
      "cdef",
      "efgh",
    ]);
    expect(() => ragService.chunkText("abcdefghi", 4, 2, 3)).toThrow(
      "indexing limit",
    );
    expect(() => ragService.chunkText("abc", 4, 4, 3)).toThrow("Invalid RAG");
  });

  it("retains exact Hindi/English/emoji content and full graphemes after 200 chunks", () => {
    const ranges = [...iterateChunkRanges(mixedText)];
    expect(ranges.length).toBeGreaterThan(200);
    expect(ranges[0][0]).toBe(0);
    expect(ranges.at(-1)[1]).toBe(mixedText.length);
    const starts = new Set();
    for (const grapheme of new Intl.Segmenter("und", {
      granularity: "grapheme",
    }).segment(mixedText)) {
      starts.add(grapheme.index);
    }
    starts.add(mixedText.length);
    let cursor = 0;
    let reconstructed = "";
    for (const [start, end] of ranges) {
      expect(starts.has(start)).toBe(true);
      expect(starts.has(end)).toBe(true);
      expect(start).toBeLessThanOrEqual(cursor);
      expect(end).toBeGreaterThan(cursor);
      expect(
        Buffer.byteLength(mixedText.slice(start, end)),
      ).toBeLessThanOrEqual(RAG_MAX_CHUNK_BYTES);
      reconstructed += mixedText.slice(cursor, end);
      cursor = end;
    }
    expect(reconstructed).toBe(mixedText);
  });

  it("indexes the complete textbook in batches of at most 50 rows with zero paid API calls", async () => {
    const provider = jest
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("Provider forbidden in offline test"));
    const rows = [{ name: "textbook", index: 0, content: "previous version" }];
    const client = transactionalMock(rows);
    connect.mockResolvedValue(client);

    const indexed = await ragService.addDocument("textbook", mixedText);
    const expected = ragService.chunkText(mixedText);
    expect(indexed).toEqual({ success: true, chunksCount: expected.length });
    expect(indexed.chunksCount).toBeGreaterThan(200);
    expect(rows.map((r) => r.content)).toEqual(expected);
    expect(rows.map((r) => r.index)).toEqual(expected.map((_, i) => i));
    const insertCalls = client.query.mock.calls.filter(([sql]) =>
      sql.includes("INSERT INTO document_chunks"),
    );
    expect(insertCalls.length).toBe(
      Math.ceil(expected.length / RAG_INSERT_BATCH_SIZE),
    );
    for (const [, args] of insertCalls)
      expect(args.length).toBeLessThanOrEqual(3 * RAG_INSERT_BATCH_SIZE);
    const statements = client.query.mock.calls.map(([sql]) => sql);
    expect(
      statements.findIndex((sql) => sql.includes("pg_advisory_xact_lock")),
    ).toBeLessThan(
      statements.findIndex((sql) => sql.startsWith("DELETE FROM")),
    );
    expect(statements.at(-1)).toBe("COMMIT");
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(provider).not.toHaveBeenCalled();
  });

  it("preserves the old index after a mid-ingest failure", async () => {
    const originalRows = [
      { name: "textbook", index: 0, content: "previous version" },
    ];
    const rows = [...originalRows];
    const client = transactionalMock(rows, { failBatch: 2, code: "22000" });
    connect.mockResolvedValue(client);
    await expect(ragService.addDocument("textbook", mixedText)).rejects.toThrow(
      "injected failure",
    );
    expect(rows).toEqual(originalRows);
    expect(client.query.mock.calls.at(-1)[0]).toBe("ROLLBACK");
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("retries one proven rollback and never retries an ambiguous commit", async () => {
    const rows = [{ name: "textbook", index: 0, content: "previous version" }];
    const transient = transactionalMock(rows, { failBatch: 2, code: "40001" });
    const success = transactionalMock(rows);
    connect.mockResolvedValueOnce(transient).mockResolvedValueOnce(success);
    expect(await ragService.addDocument("textbook", mixedText)).toEqual({
      success: true,
      chunksCount: ragService.chunkText(mixedText).length,
    });
    expect(transient.query.mock.calls.at(-1)[0]).toBe("ROLLBACK");
    expect(success.query.mock.calls.at(-1)[0]).toBe("COMMIT");
    expect(connect).toHaveBeenCalledTimes(2);

    const untouched = [
      { name: "new-book", index: 0, content: "previous version" },
    ];
    const ambiguous = transactionalMock(untouched, { failCommit: true });
    connect.mockReset().mockResolvedValue(ambiguous);
    await expect(ragService.addDocument("new-book", "text")).rejects.toThrow(
      "ambiguous commit",
    );
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("rejects byte overflow, invalid names and malformed Unicode before any previous rows can be touched", async () => {
    for (const [name, text] of [
      ["textbook", "x".repeat(RAG_MAX_DOCUMENT_BYTES + 1)],
      ["x".repeat(256), "text"],
      ["textbook", "a" + "\u0301".repeat(RAG_MAX_CHUNK_BYTES)],
      ["textbook", "\uD800"],
      ["textbook", "a\0b"],
    ]) {
      const rejected = await ragService.addDocument(name, text);
      expect(rejected.success).toBe(false);
      expect(connect).not.toHaveBeenCalled();
    }
  });

  it("rejects absent/learner identity and disabled integration before extraction or database work", async () => {
    getRequestIdentity.mockReturnValueOnce(null);
    await expect(
      ragService.addDocument("textbook", "text"),
    ).rejects.toMatchObject({ code: "RAG_INGESTION_FORBIDDEN" });
    getRequestIdentity.mockReturnValueOnce({ userId: "9", isAdmin: "false" });
    await expect(
      pdfProcessor.processFile("textbook", Buffer.from("%PDF")),
    ).rejects.toMatchObject({ code: "RAG_INGESTION_FORBIDDEN" });
    process.env.ENABLE_PDF_INGESTION = "false";
    await expect(
      ragService.addDocument("textbook", "text"),
    ).rejects.toMatchObject({ code: "RAG_INGESTION_DISABLED" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("prevents overlapping jobs from retaining an unbounded document queue", async () => {
    const waiters = [];
    connect.mockImplementation(
      () => new Promise((resolve) => waiters.push(resolve)),
    );
    const first = ragService.addDocument("first", "valid text 1");
    const second = ragService.addDocument("second", "valid text 2");
    await expect(
      ragService.addDocument("third", "valid text 3"),
    ).resolves.toEqual({
      success: false,
      message: expect.stringContaining("busy"),
    });
    expect(connect).toHaveBeenCalledTimes(2);
    const firstRows = [
      { name: "first", index: 0, content: "previous version" },
    ];
    const secondRows = [
      { name: "second", index: 0, content: "previous version" },
    ];
    waiters[0](transactionalMock(firstRows));
    waiters[1](transactionalMock(secondRows));
    await expect(Promise.all([first, second])).resolves.toEqual([
      { success: true, chunksCount: 1 },
      { success: true, chunksCount: 1 },
    ]);
  });

  it("retrieves FTS through identity-aware pool queries with dictionary fallback", async () => {
    query
      .mockRejectedValueOnce(Object.assign(new Error("configuration missing"), { code: "22023" }))
      .mockResolvedValueOnce({ rows: [{ content: "हिन्दी अभ्यास" }] });
    await expect(ragService.retrieveContext("अभ्यास", 2)).resolves.toContain("हिन्दी अभ्यास");
    expect(query).toHaveBeenCalledTimes(2);
    expect(query.mock.calls.map(([, params]) => params)).toEqual([
      ["english", "अभ्यास", 2],
      ["simple", "अभ्यास", 2],
    ]);
    expect(connect).not.toHaveBeenCalled();
  });

  it("rejects invalid names before starting PDF conversion", async () => {
    await expect(
      pdfProcessor.processFile("a".repeat(256), Buffer.from("%PDF")),
    ).rejects.toThrow("Document name");
    expect(connect).not.toHaveBeenCalled();
  });

  it("rejects malformed UTF-8 text uploads without replacement characters", async () => {
    await expect(
      pdfProcessor.processFile("textbook", Buffer.from([0xff, 0xfe])),
    ).rejects.toThrow();
    expect(connect).not.toHaveBeenCalled();
  });
});
