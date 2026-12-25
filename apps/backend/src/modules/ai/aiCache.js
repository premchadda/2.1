/**
 * AI Response Cache
 *
 * Caches AI responses using Redis to reduce API costs and latency.
 * Falls back gracefully when Redis is unavailable.
 */

import crypto from "crypto";
import {
  normalizePromptForCache,
  isCacheableAiResponse,
} from "./tier0Cache.js";

const L1_MAX_ENTRIES = 200;
const L1_TTL_MS = 5 * 60 * 1000;

class AICache {
  constructor(redis, ttl = 3600 * 24) {
    this.redis = redis;
    this.ttl = ttl;
    this.prefix = "ai:cache:";
    this.l1 = new Map(); // key -> { value, expiresAt }
  }

  generateKey(messages, model, templateVersion = "") {
    const normalizedMessages = Array.isArray(messages)
      ? messages.map((m) =>
          m && typeof m === "object"
            ? {
                role: String(m.role || ""),
                content: normalizePromptForCache(m.content),
              }
            : m,
        )
      : normalizePromptForCache(messages);
    const content = JSON.stringify({
      messages: normalizedMessages,
      model,
      templateVersion: templateVersion || "",
    });
    return (
      this.prefix + crypto.createHash("sha256").update(content).digest("hex")
    );
  }

  _getL1(key) {
    const entry = this.l1.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.l1.delete(key);
      return null;
    }
    this.l1.delete(key);
    this.l1.set(key, entry);
    return entry.value;
  }

  _setL1(key, value) {
    if (this.l1.has(key)) this.l1.delete(key);
    this.l1.set(key, { value, expiresAt: Date.now() + L1_TTL_MS });
    if (this.l1.size > L1_MAX_ENTRIES) {
      const oldest = this.l1.keys().next().value;
      if (oldest !== undefined) this.l1.delete(oldest);
    }
  }

  async get(messages, model, ...rest) {
    const key = this.generateKey(messages, model, ...rest);
    const localHit = this._getL1(key);
    if (localHit) return localHit;
    if (!this.redis) return null;
    try {
      const cached = await this.redis.get(key);
      if (!cached) return null;
      const parsed = JSON.parse(cached);
      this._setL1(key, parsed);
      return parsed;
    } catch {
      return null;
    }
  }

  async set(messages, model, response, ...rest) {
    if (!isCacheableAiResponse(response)) return;
    const key = this.generateKey(messages, model, ...rest);
    this._setL1(key, response);
    if (!this.redis) return;
    try {
      await this.redis.setex(key, this.ttl, JSON.stringify(response));
    } catch {
      // Silently fail — cache miss is acceptable
    }
  }
}

export default AICache;
