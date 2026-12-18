import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { gzip, gunzip } from "node:zlib";

const compress = promisify(gzip);
const decompress = promisify(gunzip);
const maxBytes = 50 * 1024 * 1024;
const idleMs = 60 * 60 * 1000;
const uuid = "[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}";
const sessionIdPattern = new RegExp(`^${uuid}$`);
const stageName = new RegExp(`^(${uuid})\\.json\\.gz$`);

const entriesIn = async (root) => {
  try {
    return await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
};

export function getStagingTests(json) {
  const record = (value) =>
    value !== null && typeof value === "object" && !Array.isArray(value);
  const tests = Array.isArray(json)
    ? json
    : record(json) && Object.hasOwn(json, "tests")
      ? json.tests
      : [json];
  return Array.isArray(tests) &&
    tests.length > 0 &&
    tests.every(
      (test) =>
        record(test) &&
        (Array.isArray(test.sections)
          ? test.sections.every(
              (section) =>
                record(section) &&
                Array.isArray(section.questions) &&
                section.questions.every(record),
            )
          : test.sections == null &&
            Array.isArray(test.questions) &&
            test.questions.every(record)),
    )
    ? tests
    : null;
}

export function createTestUploadStaging(
  root = path.resolve(".staged-test-imports"),
) {
  async function lookup(sessionId) {
    if (typeof sessionId !== "string" || !sessionIdPattern.test(sessionId)) {
      return null;
    }
    for (const entry of await entriesIn(root)) {
      if (!entry.isFile()) continue;
      const match = stageName.exec(entry.name);
      // Request identifiers are used only for equality, never as path inputs.
      if (match?.[1] === sessionId) {
        return path.join(root, entry.name);
      }
    }
    return null;
  }

  async function readOwned(file, ownerId, { refresh = false } = {}) {
    let handle;
    try {
      // Inspect, read and touch the same open file, not separate path lookups.
      // Windows requires write access (O_RDWR) on the handle to call futime via handle.utimes.
      const accessFlag = refresh ? constants.O_RDWR : constants.O_RDONLY;
      handle = await fs.open(file, accessFlag | (constants.O_NOFOLLOW ?? 0));
      const stat = await handle.stat();
      const now = new Date();
      if (!stat.isFile() || stat.mtimeMs < now.getTime() - idleMs) return null;
      const output = await decompress(await handle.readFile(), {
        maxOutputLength: maxBytes,
      });
      const payload = JSON.parse(output.toString("utf8"));
      if (payload?.owner !== String(ownerId)) return null;
      if (refresh) await handle.utimes(now, now);
      return getStagingTests(payload);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ELOOP") return null;
      throw error;
    } finally {
      await handle?.close();
    }
  }

  return {
    async stage(ownerId, json) {
      const tests = getStagingTests(json);
      if (!tests) throw new TypeError("Invalid full-test batch");
      // Storage accepts only parsed test data. The original network payload,
      // filename and ZIP entries are never written to disk.
      const serialized = JSON.stringify({ owner: String(ownerId), tests });
      if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
        const error = new RangeError("The staged test batch exceeds 50 MiB");
        error.code = "IMPORT_BATCH_TOO_LARGE";
        throw error;
      }
      const encoded = await compress(serialized);
      await fs.mkdir(root, { recursive: true, mode: 0o700 });
      const cutoff = Date.now() - idleMs;
      for (const entry of await entriesIn(root)) {
        if (!entry.isFile() || !stageName.test(entry.name)) continue;
        const file = path.join(root, entry.name);
        const stat = await fs.stat(file).catch(() => null);
        if (stat && stat.mtimeMs < cutoff) {
          await fs.rm(file, { force: true }).catch(() => {});
        }
      }
      const id = randomUUID();
      const file = path.join(root, `${id}.json.gz`);
      await fs.writeFile(file, encoded, { flag: "wx", mode: 0o600 });
      return id;
    },

    async read(ownerId, id) {
      const file = await lookup(id);
      if (file === null) return null;
      return readOwned(file, ownerId, { refresh: true });
    },

    async finish(ownerId, id) {
      const file = await lookup(id);
      if (file !== null && (await readOwned(file, ownerId))) {
        await fs.rm(file, { force: true });
      }
    },
  };
}
