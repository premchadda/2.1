import { createHash } from "node:crypto";
import { expect, it, jest } from "@jest/globals";
import {
  findReusableAssetVersion,
  prepareAssetVersion,
} from "../modules/questions/assetVersions.service.js";

const file = { buffer: Buffer.from("sample synthetic asset") };
const sha256 = createHash("sha256").update(file.buffer).digest("hex");
const fields = { assetId: "q-diagram", versionId: "v1", sha256 };

it("pins actual bytes and keeps the original logical identity when revising an asset", async () => {
  const first = await prepareAssetVersion(file, fields);
  expect(first.metadata).toMatchObject({
    ...fields,
    byteLength: file.buffer.length,
  });
  await expect(
    prepareAssetVersion(file, { ...fields, sha256: "0".repeat(64) }),
  ).rejects.toMatchObject({ status: 400 });
  const second = await prepareAssetVersion(
    file,
    {},
    { id: 5, metadata: first.metadata },
  );
  expect(second.metadata.assetId).toBe(first.metadata.assetId);
  expect(second.metadata.versionId).not.toBe(first.metadata.versionId);
  expect(second.metadata.previousAssetId).toBe(5);
});

it("locks the explicit key before reuse and rejects immutable collisions and trash", async () => {
  const { metadata } = await prepareAssetVersion(file, fields);
  const candidate = { id: 4, type: "image/png", is_active: true, metadata };
  const lookup = (row) => ({
    query: jest
      .fn()
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [row] }),
  });
  const client = lookup(candidate);
  await expect(
    findReusableAssetVersion(client, metadata, "image/png"),
  ).resolves.toEqual(candidate);
  expect(client.query.mock.calls[0][0]).toContain("pg_advisory_xact_lock");
  await expect(
    findReusableAssetVersion(lookup(candidate), metadata, "image/jpeg"),
  ).rejects.toMatchObject({ status: 409 });
  await expect(
    findReusableAssetVersion(
      lookup({ ...candidate, is_active: false }),
      metadata,
      "image/png",
    ),
  ).rejects.toMatchObject({ status: 409 });
});
