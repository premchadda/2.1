// Generate the versioned PWA install icons for both apps from their own SVG.
// Run from any directory: node apps/frontend/scripts/generate-icons.mjs
// Retain legacy icon files for older installed manifests/service workers.
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../");
const variants = [
  [192, "192"],
  [512, "512"],
  [192, "192-maskable"],
  [512, "512-maskable"],
  [180, "apple-touch"],
];

for (const [app, brand] of [["frontend", "learner-v2"], ["admin-panel", "admin-v2"]]) {
  const outDir = resolve(root, app, "public/icons");
  const source = readFileSync(resolve(outDir, brand + ".svg"));
  for (const [size, suffix] of variants) {
    // Both source designs are opaque and keep the glyph inside a 40%-radius
    // safe zone. PNG and maskable variants need no additional padding.
    const name = brand + "-" + suffix + ".png";
    await sharp(source).resize(size, size).png().toFile(resolve(outDir, name));
    console.log("Generated " + app + "/" + name + " (" + size + "x" + size + ")");
  }
}
