import {
  normalizePromptForCache,
  buildTier0CacheKey,
  isCacheableAiResponse,
  pickBestSemanticHit,
} from "../modules/ai/tier0Cache.js";

describe("Tier 0 AI Companion semantic cache helper", () => {
  test("normalizes whitespace, casing, and Hindi NFC canonically", () => {
    const a = buildTier0CacheKey({
      prompt: "  Explain   Article   21  ",
      language: "en",
    });
    const b = buildTier0CacheKey({
      prompt: "explain article 21",
      language: "en",
    });
    expect(a).toBe(b);
    expect(normalizePromptForCache("  नमस्ते\u0902  ")).toBe(
      "नमस्ते\u0902".normalize("NFC"),
    );
  });

  test("rejects degraded search fallback responses from caching", () => {
    expect(isCacheableAiResponse({ text: "cached", provider: "search" })).toBe(
      false,
    );
    expect(isCacheableAiResponse({ text: "fallback", isFallback: true })).toBe(
      false,
    );
    expect(
      isCacheableAiResponse({
        text: "Verified answer",
        provider: "openrouter",
      }),
    ).toBe(true);
  });

  test("picks highest valid semantic match >= 0.92 and ignores weak/fallback rows", () => {
    const hit = pickBestSemanticHit([
      { answer: "weak", similarity: 0.89, provider: "openrouter" },
      { answer: "bad fallback", similarity: 0.99, provider: "search" },
      { answer: "good hit", similarity: 0.94, provider: "openrouter" },
      { answer: "best hit", similarity: 0.96, provider: "verified_kb" },
    ]);
    expect(hit.answer).toBe("best hit");
    expect(hit.similarity).toBe(0.96);
  });
});
