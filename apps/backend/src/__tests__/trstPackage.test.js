import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createTestUploadStaging,
  getStagingTests,
} from "../services/import/stagedTestUploads.js";
import { readTrstPackage } from "../services/import/trstPackage.js";

// Synthetic ZIP32 fixtures. Both archives have valid ZIP CRCs. Only the
// original one matches the question checksum declared in the manifest.
const valid = Buffer.from(
  "UEsDBBQAAAAIAD1MjF2Ia50rmAAAAM4AAAANAAAAbWFuaWZlc3QuanNvbk2MWw7CIBQFt9LwbRoeBYrL0G6A8oiYCAhook337sXExL87czNnQz6Vm27oOKDldF7QYUBPV2pIsSsy4m5Mik2H6Ep375C7c7GVV04hftussyvjtUIGv+Zqq6AJ3PcHAMz9uF405QJg+49gAq+aGOOxMlYpqdi8UkulFRwzxhR11lMqpeGTt4IoM1PtubeKazGtVDCF9v0DUEsDBBQAAAAIAD1MjF3kPYykKwAAADkAAAAKAAAAcGFwZXIuanNvbqtWKkktLilWsoquVipOTS7JzM+DcApLgeJwXmaKkpVSWmZRcYlSbSwYAgBQSwECFAMUAAAACAA9TIxdiGudK5gAAADOAAAADQAAAAAAAAAAAAAAgAEAAAAAbWFuaWZlc3QuanNvblBLAQIUAxQAAAAIAD1MjF3kPYykKwAAADkAAAAKAAAAAAAAAAAAAACAAcMAAABwYXBlci5qc29uUEsFBgAAAAACAAIAcwAAABYBAAAAAA==",
  "base64",
);
const edited = Buffer.from(
  "UEsDBBQAAAAIAD1MjF2Ia50rmAAAAM4AAAANAAAAbWFuaWZlc3QuanNvbk2MWw7CIBQFt9LwbRoeBYrL0G6A8oiYCAhook337sXExL87czNnQz6Vm27oOKDldF7QYUBPV2pIsSsy4m5Mik2H6Ep375C7c7GVV04hftussyvjtUIGv+Zqq6AJ3PcHAMz9uF405QJg+49gAq+aGOOxMlYpqdi8UkulFRwzxhR11lMqpeGTt4IoM1PtubeKazGtVDCF9v0DUEsDBBQAAAAIAD1MjF10z12kKwAAADkAAAAKAAAAcGFwZXIuanNvbqtWKkktLilWsoquVipOTS7JzM+DcApLgeJwXmaKkpVSfklGapFSbSwYAgBQSwECFAMUAAAACAA9TIxdiGudK5gAAADOAAAADQAAAAAAAAAAAAAAgAEAAAAAbWFuaWZlc3QuanNvblBLAQIUAxQAAAAIAD1MjF10z12kKwAAADkAAAAKAAAAAAAAAAAAAACAAcMAAABwYXBlci5qc29uUEsFBgAAAAACAAIAcwAAABYBAAAAAA==",
  "base64",
);

test("reads TRST v1 into the same JSON used for test selection", async () => {
  const { bytes, json } = await readTrstPackage(valid);
  expect(JSON.parse(bytes.toString("utf8"))).toEqual(json);
  expect(json.tests[0].sections[0].questions[0].id).toBe("first");
});

test("rejects changed content, truncated files and oversized entries", async () => {
  const oversized = Buffer.from(valid);
  const directory = oversized.readUInt32LE(oversized.length - 6);
  oversized.writeUInt32LE(51 * 1024 * 1024, directory + 24);
  for (const file of [edited, valid.subarray(0, -1), oversized]) {
    await expect(readTrstPackage(file)).rejects.toThrow();
  }
});

describe("private multi-batch staging", () => {
  let root;
  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "trst-staging-test-"));
  });
  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  test("retains 55 JSON tests across 11 batches and independent store instances", async () => {
    const questions = [
      { id: "q1", question: "प्रश्न", options: ["A", "B"], correctAnswer: "B" },
    ];
    const tests = Array.from({ length: 55 }, (_, i) => ({
      title: `Paper ${i + 1}`,
      sections: [{ name: "English", questions }],
    }));
    const session = await createTestUploadStaging(root).stage(100, { tests });
    const stage = createTestUploadStaging(root);
    for (let i = 0; i < tests.length; i += 5) {
      expect((await stage.read(100, session)).slice(i, i + 5)).toEqual(
        tests.slice(i, i + 5),
      );
    }
    await stage.finish(100, session);
    await expect(stage.read(100, session)).resolves.toBeNull();
    expect(await fs.readdir(root)).toEqual([]);
  });

  test("round trips a TRST package and limits reads and removal to its owner", async () => {
    const { json } = await readTrstPackage(valid);
    const stage = createTestUploadStaging(root);
    const session = await stage.stage(100, json);
    await expect(stage.read(101, session)).resolves.toBeNull();
    await stage.finish(101, session);
    await expect(stage.read(100, session)).resolves.toEqual(json.tests);
    const [name] = await fs.readdir(root);
    expect(name).toMatch(/\.json\.gz$/);
    if (process.platform !== "win32") {
      expect((await fs.stat(path.join(root, name))).mode & 0o777).toBe(0o600);
    }
  });

  test("invalid batches do not create staged files", async () => {
    const stage = createTestUploadStaging(root);
    expect(
      getStagingTests({ title: "Flat", questions: [{ id: "a" }] }),
    ).toEqual([{ title: "Flat", questions: [{ id: "a" }] }]);
    for (const bad of [null, {}, [], { tests: [null] }, { sections: [{}] }]) {
      await expect(stage.stage(100, bad)).rejects.toThrow(
        "Invalid full-test batch",
      );
    }
    expect(await fs.readdir(root)).toEqual([]);
  });

  test("expires idle files without removing active batches", async () => {
    const stage = createTestUploadStaging(root);
    const data = { title: "Paper", questions: [{ id: "a" }] };
    const old = await stage.stage(100, data);
    const [name] = await fs.readdir(root);
    const stale = new Date(Date.now() - 61 * 60 * 1000);
    await fs.utimes(path.join(root, name), stale, stale);
    await expect(stage.read(100, old)).resolves.toBeNull();
    const fresh = await stage.stage(100, data);
    await expect(stage.read(100, fresh)).resolves.toEqual([data]);
    expect(await fs.readdir(root)).toHaveLength(1);
  });
});
