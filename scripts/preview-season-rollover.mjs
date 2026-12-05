import { readFile, stat } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { previewSeasonRollover } from "../apps/backend/src/modules/exams/seasonRolloverPlan.js";

export { previewSeasonRollover };

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  try {
    if (process.argv.length !== 3)
      throw new Error(
        "Usage: node scripts/preview-season-rollover.mjs <manifest.json>",
      );
    const file = process.argv[2];
    const stats = await stat(file);
    if (!stats.isFile() || stats.size > 4 * 1024 * 1024)
      throw new Error("Expected a manifest file up to 4 MB");
    const raw = await readFile(file, "utf8");
    if (Buffer.byteLength(raw) > 4 * 1024 * 1024)
      throw new Error("Manifest exceeds 4 MB");
    const preview = previewSeasonRollover(
      JSON.parse(raw.replace(/^\uFEFF/, "")),
    );
    console.log(JSON.stringify(preview, null, 2));
    if (preview.validation.conflicts.length) process.exitCode = 1;
  } catch (error) {
    console.error(
      error.code ? `Rollover preview failed (${error.code})` : error.message,
    );
    process.exitCode = 1;
  }
}
