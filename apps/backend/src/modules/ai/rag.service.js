import { pool } from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";

import {
  assertDocumentName,
  assertDocumentText,
  iterateChunkRanges,
  RAG_INSERT_BATCH_SIZE,
  RAG_MAX_CHUNKS,
} from "./ragChunking.js";
import { assertRagIngestionAuthorized } from "./ragIngestionGuard.js";

const MAX_CONCURRENT_INDEX_JOBS = 2;
const INDEX_JOB_TIMEOUT_MS = 120_000;
const RETRYABLE_TRANSACTION_CODES = new Set(["40001", "40P01", "55P03"]);
let activeIndexJobs = 0;

/**
 * Persist a complete replacement in one transaction. Unlike an unguarded
 * DELETE+INSERT, a per-name transaction advisory lock also serializes two
 * simultaneous first-time imports of the same document. Readers observe
 * the previous index until the complete replacement commits.
 */
async function replaceDocumentOnce(name, text, ranges, deadline) {
  let client;
  let inTransaction = false;
  let commitStarted = false;
  try {
    client = await pool.connect();
    await client.query("BEGIN");
    inTransaction = true;
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))",
      [`trstprep:rag:document:${name}`],
    );
    await client.query("DELETE FROM document_chunks WHERE document_name = $1", [
      name,
    ]);

    for (
      let offset = 0;
      offset < ranges.length;
      offset += RAG_INSERT_BATCH_SIZE
    ) {
      if (Date.now() > deadline) {
        throw new Error("Document indexing exceeded its processing time limit");
      }
      const batch = ranges.slice(offset, offset + RAG_INSERT_BATCH_SIZE);
      const params = [];
      const values = batch.map(([start, end], index) => {
        const parameter = index * 3;
        params.push(name, offset + index, text.slice(start, end));
        return `($${parameter + 1}, $${parameter + 2}, $${parameter + 3})`;
      });
      await client.query(
        `INSERT INTO document_chunks (document_name, chunk_index, content)
         VALUES ${values.join(", ")}`,
        params,
      );
    }

    if (Date.now() > deadline) {
      throw new Error("Document indexing exceeded its processing time limit");
    }
    commitStarted = true;
    await client.query("COMMIT");
    inTransaction = false;
    return { ok: true };
  } catch (error) {
    if (client && inTransaction) {
      try {
        await client.query("ROLLBACK");
        inTransaction = false;
        // Only retry an explicitly aborted transaction. A lost COMMIT response
        // is ambiguous, so never automatically replay it as if nothing changed.
        if (!commitStarted && RETRYABLE_TRANSACTION_CODES.has(error.code)) {
          return { ok: false, retryable: true, error };
        }
      } catch {
        // Release with an error below to discard a potentially broken client.
      }
    }
    throw error;
  } finally {
    if (client)
      client.release(
        inTransaction
          ? new Error("RAG index transaction state unknown")
          : undefined,
      );
  }
}

/**
 * GIN tsvector full-text-search RAG Service. This document path does not call
 * the paid semantic embedding provider.
 */
export const ragService = {
  /**
   * Compatibility helper for callers/tests that explicitly need the chunks.
   * Ingestion retains only source ranges, not duplicated strings.
   */
  chunkText(
    text,
    chunkSize = 1000,
    chunkOverlap = 200,
    maxChunks = RAG_MAX_CHUNKS,
  ) {
    if (!text || typeof text !== "string") return [];
    assertDocumentText(text);
    return Array.from(
      iterateChunkRanges(text, chunkSize, chunkOverlap, maxChunks),
      ([start, end]) => text.slice(start, end),
    );
  },

  async addDocument(documentName, text) {
    assertRagIngestionAuthorized();
    if (activeIndexJobs >= MAX_CONCURRENT_INDEX_JOBS) {
      return {
        success: false,
        message: "Document indexer is busy; retry shortly",
      };
    }
    activeIndexJobs++;
    try {
      let ranges;
      try {
        assertDocumentName(documentName);
        assertDocumentText(text);
        // Preflight every range before opening a transaction or deleting prior
        // rows. Memory is bounded to the capped number of offset pairs.
        ranges = Array.from(iterateChunkRanges(text));
      } catch (error) {
        if (error instanceof RangeError) {
          return { success: false, message: error.message };
        }
        throw error;
      }

      const deadline = Date.now() + INDEX_JOB_TIMEOUT_MS;
      let result = await replaceDocumentOnce(
        documentName,
        text,
        ranges,
        deadline,
      );
      if (!result.ok && result.retryable && Date.now() < deadline) {
        // One bounded retry for deadlocks, serialization failures and lock
        // contention after a confirmed rollback. No provider calls are repeated.
        await new Promise((resolve) => setTimeout(resolve, 50));
        result = await replaceDocumentOnce(
          documentName,
          text,
          ranges,
          deadline,
        );
      }
      if (!result.ok) throw result.error;

      logger.info(
        { document: documentName, chunks: ranges.length },
        "[RAG] Document indexed",
      );
      return { success: true, chunksCount: ranges.length };
    } catch (error) {
      logger.error({ err: error }, "[RAG] Indexing failed");
      throw error;
    } finally {
      activeIndexJobs--;
    }
  },

  /**
   * Retrieve relevant document chunks using PostgreSQL Full Text Search.
   * Multi-pass: 'english' stemming first, then 'simple' (no stemming —
   * Hindi/Hinglish recall), then 'hindi' when the dictionary is installed.
   * Each pass is guarded: a missing dictionary (42883/22023) falls through
   * to the next instead of 500ing, and without the fallbacks the LLM would
   * silently answer with no course context.
   */
  async retrieveContext(query, limit = 3) {
    if (!query || typeof query !== "string") return "";

    // pool.query establishes transaction-local identity on the RLS runtime
    // pool. A directly borrowed client without BEGIN would lose the verified
    // request's admin/user identity and silently return an empty corpus.
    // Separate transactions preserve fallback after a missing dictionary.
    const runPass = async (dict) =>
      pool.query(
        `SELECT content, ts_rank_cd(tsv_content, plainto_tsquery($1, $2)) AS rank
       FROM document_chunks
       WHERE tsv_content @@ plainto_tsquery($1, $2)
       ORDER BY rank DESC
       LIMIT $3`,
        [dict, query, limit],
      );

    try {
      // Find matching chunks using standard plainto_tsquery and ts_rank
      let result = null;
      for (const dict of ["english", "simple", "hindi"]) {
        try {
          result = await runPass(dict);
        } catch (dictErr) {
          // Missing text-search dictionary (or bad config) — try the next.
          const code = String(dictErr?.code || "");
          if (
            code === "42883" ||
            code === "22023" ||
            /dictionary|configuration/i.test(dictErr?.message || "")
          ) {
            result = null;
            continue;
          }
          throw dictErr;
        }
        if (result && result.rows.length > 0) break;
      }

      if (!result || result.rows.length === 0) {
        return "";
      }

      return result.rows
        .map((row, index) => `[Context Chunk ${index + 1}]:\n${row.content}`)
        .join("\n\n");
    } catch (error) {
      logger.error({ err: error }, "[RAG] Context retrieval failed");
      try {
        const { default: AiGenerationLog } =
          await import("../../data/models/ai/AiGenerationLog.js");
        await AiGenerationLog.logFailure({
          entityType: "rag_retrieve",
          prompt: String(query).substring(0, 500),
          errorMessage: error.message,
          metadata: { limit },
        }).catch(() => {});
      } catch {
        /* failure logging is best-effort */
      }
      return "";
    }
  },
};
