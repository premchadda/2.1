import { createHash, randomUUID } from "node:crypto";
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
const stageName = new RegExp(`^([a-f0-9]{64})_(${uuid})\\.json\\.gz$`);
const ownerKey = (ownerId) =>
  createHash("sha256").update(String(ownerId)).digest("hex");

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
  async function lookup(ownerId, sessionId) {
    if (typeof sessionId !== "string" || !sessionIdPattern.test(sessionId)) {
      return null;
    }
    const owner = ownerKey(ownerId);
    for (const entry of await entriesIn(root)) {
      if (!entry.isFile()) continue;
      const match = stageName.exec(entry.name);
      // Request identifiers are used only for equality, never as path inputs.
      if (match?.[1] === owner && match[2] === sessionId) {
        return path.join(root, entry.name);
      }
    }
    return null;
  }

  return {
    async stage(ownerId, json) {
      if (!getStagingTests(json))
        throw new TypeError("Invalid full-test batch");
      // Storage accepts only parsed test data. The original network payload,
      // filename and ZIP entries are never written to disk.
      const serialized = JSON.stringify(json);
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
      const file = path.join(root, `${ownerKey(ownerId)}_${id}.json.gz`);
      await fs.writeFile(file, encoded, { flag: "wx", mode: 0o600 });
      return id;
    },

    async read(ownerId, id) {
      const file = await lookup(ownerId, id);
      if (file === null) return null;
      try {
        const { mtimeMs } = await fs.stat(file);
        const now = new Date();
        if (mtimeMs < now.getTime() - idleMs) return null;
        await fs.utimes(file, now, now);
        const input = await fs.readFile(file);
        const output = await decompress(input, { maxOutputLength: maxBytes });
        return getStagingTests(JSON.parse(output.toString("utf8")));
      } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
      }
    },

    async finish(ownerId, id) {
      const file = await lookup(ownerId, id);
      if (file !== null) await fs.rm(file, { force: true });
    },
  };
}
