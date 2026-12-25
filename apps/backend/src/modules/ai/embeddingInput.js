/**
 * A conservative UTF-8 byte budget for the default byte-BPE embedding model.
 * Counting JS code units as tokens underestimates Hindi/emoji substantially.
 * Keep complete Unicode code points; do not cut a surrogate pair or send
 * more bytes than the configured token budget. Exact provider usage still
 * comes from the embedding response.
 */
export function truncateEmbeddingInput(text, byteBudget = 8000) {
  if (Buffer.byteLength(text, "utf8") <= byteBudget) return text;
  let used = 0;
  let end = 0;
  for (const point of text) {
    const bytes = Buffer.byteLength(point, "utf8");
    if (used + bytes > byteBudget) break;
    used += bytes;
    end += point.length;
  }
  return text.slice(0, end);
}
