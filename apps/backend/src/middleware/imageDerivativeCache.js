import fs from "node:fs/promises";
import path from "node:path";
import { constants } from "node:fs";
import { createHash, randomUUID } from "node:crypto";

export const digest = (value) =>
  createHash("sha256").update(value).digest("hex");
const validKey = /^[a-f0-9]{64}$/;
const MiB = 1024 * 1024;
const bounded = (raw, fallback, max) => {
  const n = Number(raw);
  return raw != null && raw !== "" && Number.isSafeInteger(n) && n >= 0
    ? Math.min(n, max)
    : fallback;
};
export const inside = (root, candidate) =>
  candidate.startsWith(root + path.sep);

// Process-local memory LRU plus optional, private, single-writer disk directory.
// All disk writes are atomic, with a checksum to detect corrupt entries.
export function createDerivativeCache({
  directory = process.env.IMAGE_CACHE_DIR,
  ttlMs = bounded(process.env.IMAGE_CACHE_TTL_SECONDS, 3600, 86400) * 1000,
  memoryBytes = bounded(process.env.IMAGE_CACHE_MEMORY_MB, 16, 64) * MiB,
  diskBytes = bounded(process.env.IMAGE_CACHE_DISK_MB, 128, 512) * MiB,
  maxEntries = 512,
  forbiddenDirs = [],
  now = Date.now,
} = {}) {
  const memory = new Map();
  let bytes = 0;
  let diskPromise;
  let diskQueue = Promise.resolve();
  const drop = (key) => {
    const old = memory.get(key);
    if (old) {
      bytes -= old.buffer.length;
      memory.delete(key);
    }
  };
  const remember = (key, buffer, expires) => {
    if (!ttlMs || !memoryBytes || maxEntries < 1 || buffer.length > memoryBytes)
      return;
    drop(key);
    for (const [k, entry] of memory) if (entry.expires <= now()) drop(k);
    while (bytes + buffer.length > memoryBytes || memory.size >= maxEntries)
      drop(memory.keys().next().value);
    memory.set(key, { buffer, expires });
    bytes += buffer.length;
  };
  const diskDirectory = async () => {
    if (
      !directory ||
      !path.isAbsolute(directory) ||
      !ttlMs ||
      !diskBytes ||
      maxEntries < 1
    )
      return null;
    if (!diskPromise)
      diskPromise = (async () => {
        const root = path.resolve(directory);
        // Reject web-served roots (including symlink aliases), never create a cache in them.
        const blocked = await Promise.all(
          forbiddenDirs.map(async (dir) => {
            try {
              return await fs.realpath(dir);
            } catch {
              return path.resolve(dir);
            }
          }),
        );
        if (
          blocked.some(
            (dir) => root === dir || inside(dir, root) || inside(root, dir),
          )
        )
          return null;
        // Resolve the nearest existing parent BEFORE mkdir, so a symlinked
        // ancestor cannot create a directory inside a web-served root.
        let ancestor = root;
        for (;;) {
          try {
            if ((await fs.realpath(ancestor)) !== ancestor) return null;
            break;
          } catch (error) {
            if (error.code !== "ENOENT") return null;
            const parent = path.dirname(ancestor);
            if (parent === ancestor) return null;
            ancestor = parent;
          }
        }
        await fs.mkdir(root, { recursive: true, mode: 0o700 });
        if ((await fs.realpath(root)) !== root) return null;
        const stat = await fs.lstat(root);
        if (
          !stat.isDirectory() ||
          stat.mode & 0o077 ||
          (typeof process.getuid === "function" &&
            stat.uid !== process.getuid())
        )
          return null;
        await prune(root, 0);
        return root;
      })().catch(() => null);
    return diskPromise;
  };
  const serialize = (fn) => {
    const result = diskQueue.then(fn).catch(() => null);
    diskQueue = result.then(() => undefined);
    return result;
  };
  const prune = async (root, incomingBytes) => {
    let total = 0;
    const entries = [];
    for (const name of await fs.readdir(root)) {
      // A previous crashed writer may have left an incomplete atomic file.
      // The dedicated directory is explicitly single-writer.
      if (/^[a-f0-9]{64}\.[a-f0-9-]{36}\.tmp$/.test(name)) {
        await fs.unlink(path.join(root, name));
        continue;
      }
      if (!/^[a-f0-9]{64}\.bin$/.test(name)) continue;
      const file = path.join(root, name);
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.mtimeMs + ttlMs <= now()) {
        await fs.unlink(file);
        continue;
      }
      total += stat.size;
      entries.push({ file, size: stat.size, time: stat.mtimeMs });
    }
    entries.sort((a, b) => a.time - b.time);
    while (
      entries.length &&
      (total + incomingBytes > diskBytes ||
        entries.length + (incomingBytes ? 1 : 0) > maxEntries)
    ) {
      const old = entries.shift();
      await fs.unlink(old.file);
      total -= old.size;
    }
  };
  return {
    async get(key) {
      if (!validKey.test(key)) return null;
      const hit = memory.get(key);
      if (hit && hit.expires > now()) {
        memory.delete(key);
        memory.set(key, hit);
        return hit.buffer;
      }
      drop(key);
      const root = await diskDirectory();
      if (!root) return null;
      return serialize(async () => {
        const file = path.join(root, key + ".bin");
        let handle;
        try {
          handle = await fs.open(
            file,
            constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
          );
          const stat = await handle.stat();
          if (
            !stat.isFile() ||
            stat.size <= 64 ||
            stat.size > Math.min(diskBytes, 8 * MiB + 64) ||
            stat.mtimeMs + ttlMs <= now()
          )
            throw new Error("expired or invalid");
          const data = await handle.readFile();
          const buffer = data.subarray(64);
          if (
            data.length !== stat.size ||
            data.subarray(0, 64).toString() !== digest(buffer)
          )
            throw new Error("corrupt derivative");
          remember(key, buffer, stat.mtimeMs + ttlMs);
          return buffer;
        } catch {
          await fs.unlink(file).catch(() => {});
          return null;
        } finally {
          await handle?.close().catch(() => {});
        }
      });
    },
    async put(key, buffer) {
      if (
        !validKey.test(key) ||
        !Buffer.isBuffer(buffer) ||
        !buffer.length ||
        buffer.length > 8 * MiB
      )
        return;
      remember(key, buffer, now() + ttlMs);
      const root = await diskDirectory();
      if (!root || buffer.length + 64 > diskBytes) return;
      await serialize(async () => {
        const target = path.join(root, key + ".bin");
        const temporary = path.join(root, `${key}.${randomUUID()}.tmp`);
        try {
          await prune(root, buffer.length + 64);
          await fs.writeFile(
            temporary,
            Buffer.concat([Buffer.from(digest(buffer)), buffer]),
            { mode: 0o600, flag: "wx" },
          );
          await fs.rename(temporary, target);
        } finally {
          await fs.unlink(temporary).catch(() => {});
        }
      });
    },
  };
}
