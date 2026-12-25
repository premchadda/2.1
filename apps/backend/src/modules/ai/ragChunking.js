/**
 * Internal document ingest resource limits. Chunk count is no longer a fixed
 * 200-chunk cutoff; the entire source is accepted up to an explicit byte/row
 * ceiling. The source is already an extracted string so index offsets rather
 * than duplicate chunk strings are retained prior to transactional insertion.
 */
export const RAG_MAX_DOCUMENT_BYTES = 4 * 1024 * 1024;
export const RAG_MAX_CHUNKS = 6000;
export const RAG_MAX_CHUNK_BYTES = 8000;
export const RAG_INSERT_BATCH_SIZE = 50;

const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });

export function assertDocumentName(documentName) {
  if (
    typeof documentName !== "string" ||
    documentName.length > 510 ||
    !documentName.trim() ||
    !documentName.isWellFormed() ||
    documentName.includes("\0") ||
    [...documentName].length > 255
  ) {
    throw new RangeError("Document name must contain 1–255 valid characters");
  }
}

export function assertDocumentText(text) {
  if (typeof text !== "string" || !text) {
    throw new RangeError("No content to index");
  }
  if (Buffer.byteLength(text, "utf8") > RAG_MAX_DOCUMENT_BYTES) {
    throw new RangeError(
      "Document exceeds the 4 MiB extracted-text indexing limit; split the document before indexing.",
    );
  }
  if (!text.trim()) throw new RangeError("No content to index");
  if (text.includes("\0") || !text.isWellFormed()) {
    throw new RangeError(
      "Document must contain well-formed Unicode text without NUL characters",
    );
  }
}

/**
 * Yield contiguous source ranges with up to `chunkOverlap` graphemes of
 * context and a strict UTF-8 byte cap. No surrogate pair, combining sequence,
 * or Devanagari conjunct is split and no suffix is omitted. A final window
 * containing only repeated overlap is not emitted.
 */
export function* iterateChunkRanges(
  text,
  chunkSize = 1000,
  chunkOverlap = 200,
  maxChunks = RAG_MAX_CHUNKS,
  maxChunkBytes = RAG_MAX_CHUNK_BYTES,
) {
  if (!text || typeof text !== "string") return;
  if (
    !Number.isInteger(chunkSize) ||
    !Number.isInteger(chunkOverlap) ||
    !Number.isInteger(maxChunks) ||
    !Number.isInteger(maxChunkBytes) ||
    chunkSize < 1 ||
    chunkSize > 1000 ||
    chunkOverlap < 0 ||
    chunkOverlap >= chunkSize ||
    maxChunks < 1 ||
    maxChunks > RAG_MAX_CHUNKS ||
    maxChunkBytes < 1 ||
    maxChunkBytes > RAG_MAX_CHUNK_BYTES
  ) {
    throw new RangeError("Invalid RAG chunking limits");
  }

  // Up to one chunk's grapheme offsets in memory; content remains in text.
  let window = [];
  let bytes = 0;
  let chunkCount = 0;
  let newSegments = 0;
  const makeRange = () => {
    if (++chunkCount > maxChunks) {
      throw new RangeError(
        `Document exceeds the ${maxChunks}-chunk indexing limit; split the document before indexing.`,
      );
    }
    return [window[0].start, window[window.length - 1].end];
  };

  for (const { segment, index } of segmenter.segment(text)) {
    const segmentBytes = Buffer.byteLength(segment, "utf8");
    if (segmentBytes > maxChunkBytes) {
      throw new RangeError(
        "Document contains a Unicode grapheme larger than the chunk byte limit",
      );
    }

    if (window.length >= chunkSize || bytes + segmentBytes > maxChunkBytes) {
      yield makeRange();

      // Preserve as much overlap as fits the byte budget for the next
      // grapheme. Always make room for new content, even with tiny windows
      // or unusually large graphemes.
      let drop = Math.max(1, window.length - chunkOverlap);
      for (let i = 0; i < drop; i++) bytes -= window[i].bytes;
      while (drop < window.length && bytes + segmentBytes > maxChunkBytes) {
        bytes -= window[drop++].bytes;
      }
      window = window.slice(drop);
      newSegments = 0;
    }

    window.push({
      start: index,
      end: index + segment.length,
      bytes: segmentBytes,
    });
    bytes += segmentBytes;
    newSegments++;
  }

  if (newSegments > 0) yield makeRange();
}
