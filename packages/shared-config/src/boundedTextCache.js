/** Small process/tab-local LRU with both entry and conservative byte limits. */
export function createBoundedTextCache({
  maxEntries = 500,
  maxBytes = 4 * 1024 * 1024,
  maxEntryBytes = 256 * 1024,
} = {}) {
  const entries = new Map();
  let bytes = 0;
  const remove = (key) => {
    const entry = entries.get(key);
    if (entry) {
      bytes -= entry.bytes;
      entries.delete(key);
    }
  };
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return undefined;
      entries.delete(key);
      entries.set(key, entry);
      return entry.value;
    },
    set(key, value) {
      if (typeof key !== "string" || typeof value !== "string") return;
      const cost = 2 * (key.length + value.length) + 128;
      remove(key);
      if (cost > maxEntryBytes || cost > maxBytes || maxEntries < 1) return;
      while (entries.size >= maxEntries || bytes + cost > maxBytes)
        remove(entries.keys().next().value);
      entries.set(key, { value, bytes: cost });
      bytes += cost;
    },
    get size() {
      return entries.size;
    },
    get estimatedBytes() {
      return bytes;
    },
  };
}
