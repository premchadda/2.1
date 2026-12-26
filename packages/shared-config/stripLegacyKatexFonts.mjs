// Build-only: current browsers use WOFF2; preserve the existing first source in each KaTeX face.
export function stripLegacyKatexFonts() {
  const legacyFontFile = /(?:^|\/)KaTeX_[^/]+\.(?:woff|ttf)$/;
  const legacyFontSrc =
    /,\s*url\([^)]*KaTeX_[^)]*\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g;
  return {
    name: "strip-legacy-katex-fonts",
    apply: "build",
    enforce: "pre",
    // Plain KaTeX CSS (admin) can be cleaned before Vite resolves font URLs.
    // Keep the generated asset pass for ?url CSS and plugin-emitted assets.
    transform(source, id) {
      const normalized = id.replace(/\\/g, "/");
      if (
        !/\/node_modules\/katex\/dist\/katex(?:\.min)?\.css(?:$|\?)/.test(
          normalized,
        )
      )
        return;
      const code = source.replace(legacyFontSrc, "");
      return code === source ? undefined : { code, map: null };
    },
    generateBundle(_options, bundle) {
      for (const [fileName, asset] of Object.entries(bundle)) {
        // Vite's manifest derives its asset references from chunk metadata, not
        // just the final bundle. Remove references to intentionally deleted fonts.
        if (asset.type === "chunk" && asset.viteMetadata?.importedAssets) {
          for (const file of asset.viteMetadata.importedAssets) {
            if (legacyFontFile.test(file))
              asset.viteMetadata.importedAssets.delete(file);
          }
        }
        if (asset.type === "asset" && legacyFontFile.test(fileName)) {
          delete bundle[fileName];
          continue;
        }
        if (
          asset.type === "asset" &&
          fileName.endsWith(".css") &&
          typeof asset.source === "string" &&
          asset.source.includes("KaTeX_")
        ) {
          asset.source = asset.source.replace(legacyFontSrc, "");
        }
      }
    },
  };
}
