const stableToken = /^[0-9A-Za-z][0-9A-Za-z_.-]{0,99}$/;
const mediaPath = /^[A-Za-z0-9_.-]{1,160}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const isAssetId = (value) =>
  Number.isInteger(value) && value > 0 && value <= 2147483647;

export async function loadImportQuestionMedia(client, sections) {
  const byQuestion = new Map();
  const assetIds = new Set();
  for (const section of sections) {
    for (const question of section.questions ?? []) {
      const media = question.source?.portableMedia;
      const raw = question.imageAssetId ?? question.image_asset_id ?? null;
      const imageId =
        typeof raw === "string" && /^\d+$/.test(raw) ? Number(raw) : raw;
      if (media === undefined && imageId === null) continue;
      if (imageId !== null && !isAssetId(imageId))
        throw new Error("Invalid primary question image ID");
      if (
        media !== undefined &&
        (!Array.isArray(media) ||
          media.length > 32 ||
          media.some(
            (entry) =>
              !entry ||
              !isAssetId(entry.id) ||
              !stableToken.test(entry.assetId ?? "") ||
              !stableToken.test(entry.versionId ?? "") ||
              !digestPattern.test(entry.sha256 ?? "") ||
              !mediaPath.test(entry.path ?? ""),
          ))
      ) {
        throw new Error("Invalid portable question media references");
      }
      if (imageId !== null) assetIds.add(imageId);
      for (const item of media ?? []) assetIds.add(item.id);
      byQuestion.set(question, { imageId, media });
    }
  }
  if (!assetIds.size) return byQuestion;

  const { rows } = await client.query(
    `SELECT id, type, metadata FROM public.assets WHERE id = ANY($1::int[]) AND is_active = true FOR SHARE`,
    [[...assetIds]],
  );
  const assets = new Map(rows.map((asset) => [asset.id, asset]));
  for (const { imageId, media } of byQuestion.values()) {
    if (imageId !== null && !assets.get(imageId)?.type?.startsWith("image/")) {
      throw new Error("Primary question image must be an active image asset");
    }
    for (const item of media ?? []) {
      const saved = assets.get(item.id)?.metadata;
      if (
        saved?.assetId !== item.assetId ||
        saved.versionId !== item.versionId ||
        saved.sha256 !== item.sha256
      ) {
        throw new Error(
          "Portable question media does not match the saved asset version",
        );
      }
    }
    if (
      media?.length &&
      imageId !== null &&
      !media.some(({ id }) => id === imageId)
    ) {
      throw new Error(
        "Primary question image does not match its portable media references",
      );
    }
  }
  return byQuestion;
}
