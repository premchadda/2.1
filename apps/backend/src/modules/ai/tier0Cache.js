import crypto from "node:crypto";

/**
 * Tier 0 AI Companion Cache Key & Semantic Hit Helper (Stage 2)
 *
 * Keeps trivial/repeated exam doubts at ~5-20 ms and $0 LLM cost by:
 * 1. Normalizing whitespace/case/NFC (crucial for Hindi/Devanagari queries!)
 * 2. Computing deterministic SHA-256 exact cache keys
 * 3. Gating semantic pgvector hits at cosine similarity >= 0.92 AND rejecting
 *    degraded outage fallbacks (`provider === "search"`) so caches never poison.
 */

export const TIER0_SEMANTIC_THRESHOLD = 0.92;

export function normalizePromptForCache(text) {
  return String(text || "")
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function buildTier0CacheKey({
  prompt,
  language = "en",
  examKey = "global",
  mode = "mentor",
}) {
  const normalized = normalizePromptForCache(prompt);
  const digest = crypto
    .createHash("sha256")
    .update(`${mode}|${examKey}|${language}|${normalized}`)
    .digest("hex");
  return `ai:tier0:${digest}`;
}

export function isCacheableAiResponse(response) {
  if (!response || typeof response !== "object") return false;
  if (!response.text || typeof response.text !== "string") return false;
  if (response.text.trim().length === 0) return false;
  // Never persist degraded outage fallback replies into Tier 0 cache
  if (response.provider === "search" || response.isFallback === true) {
    return false;
  }
  return true;
}

export function pickBestSemanticHit(
  candidates,
  minSimilarity = TIER0_SEMANTIC_THRESHOLD,
) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let best = null;
  for (const row of candidates) {
    const sim = Number(row?.similarity ?? row?.score ?? 0);
    if (!Number.isFinite(sim) || sim < minSimilarity) continue;
    if (
      !isCacheableAiResponse({
        text: row?.answer ?? row?.text,
        provider: row?.provider,
      })
    ) {
      continue;
    }
    if (!best || sim > best.similarity) {
      best = { ...row, similarity: sim };
    }
  }
  return best;
}
