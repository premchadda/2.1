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
