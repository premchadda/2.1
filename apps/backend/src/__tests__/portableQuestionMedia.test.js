import { expect, it, jest } from "@jest/globals";
import { loadImportQuestionMedia } from "../services/import/portableQuestionMedia.js";

const sha256 = "a".repeat(64);
const metadata = { assetId: "diagram", versionId: "v1", sha256 };
const question = {
  imageAssetId: 15,
  source: { portableMedia: [{ id: 15, ...metadata, path: "media.0" }] },
};

it("locks active referenced assets once and preserves canonical image IDs", async () => {
  const query = jest
    .fn()
    .mockResolvedValue({ rows: [{ id: 15, type: "image/png", metadata }] });
  const otherQuestion = { imageAssetId: 15 };
  const result = await loadImportQuestionMedia({ query }, [
    { questions: [question, otherQuestion] },
  ]);
  expect(result.get(question)).toMatchObject({
    imageId: 15,
    media: question.source.portableMedia,
  });
  expect(result.get(otherQuestion).imageId).toBe(15);
  expect(query).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("FOR SHARE"), [
    [15],
  ]);
});

it("rejects missing, mismatched, and non-image primary versions", async () => {
  const columns = { id: 15, type: "image/png" };
  const query = jest
    .fn()
    .mockResolvedValueOnce({ rows: [] })
    .mockResolvedValueOnce({
      rows: [{ ...columns, metadata: { ...metadata, versionId: "v2" } }],
    })
    .mockResolvedValueOnce({
      rows: [{ ...columns, type: "application/pdf", metadata }],
    });
  const load = () =>
    loadImportQuestionMedia({ query }, [{ questions: [question] }]);
  await expect(load()).rejects.toThrow("active image asset");
  await expect(load()).rejects.toThrow("does not match");
  await expect(load()).rejects.toThrow("active image asset");
});
