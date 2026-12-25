import { test } from "node:test";
import assert from "node:assert/strict";
import { webManualChunkName } from "../../packages/shared-config/webManualChunks.mjs";

test("scoped React graph/chart libraries are not eagerly assigned to vendor", () => {
  for (const app of ["admin-panel", "frontend"]) {
    assert.equal(
      webManualChunkName(
        "/repo/node_modules/.pnpm/@xyflow+react@13/node_modules/@xyflow/react/dist/index.js",
        app,
      ),
      undefined,
    );
    assert.equal(
      webManualChunkName("/repo/node_modules/@custom/react/index.js", app),
      undefined,
    );
    assert.equal(
      webManualChunkName("/repo/node_modules/react/index.js", app),
      "vendor",
    );
    assert.equal(
      webManualChunkName("C:\\repo\\node_modules\\react-dom\\index.js", app),
      "vendor",
    );
  }
});

test("KaTeX styles do not preload KaTeX JS; dynamic JS keeps its own chunk", () => {
  for (const app of ["admin-panel", "frontend"]) {
    assert.equal(
      webManualChunkName("/repo/node_modules/katex/dist/katex.min.css", app),
      undefined,
    );
    assert.equal(
      webManualChunkName(
        "/repo/node_modules/katex/dist/katex.min.css?url",
        app,
      ),
      undefined,
    );
    assert.equal(
      webManualChunkName("/repo/node_modules/katex/dist/katex.mjs", app),
      "katex",
    );
  }
});

test("previous compatible vendor split and lazy chart behavior retained", () => {
  for (const p of ["clsx", "prop-types", "react-is"]) {
    assert.equal(
      webManualChunkName(`/repo/node_modules/${p}/index.js`, "admin-panel"),
      "vendor",
    );
  }
  assert.equal(
    webManualChunkName("/repo/node_modules/recharts/index.js", "admin-panel"),
    undefined,
  );
  assert.equal(
    webManualChunkName("/repo/node_modules/recharts/index.js", "frontend"),
    "recharts",
  );
  assert.equal(
    webManualChunkName(
      "/repo/node_modules/react-router/index.js",
      "admin-panel",
    ),
    "vendor",
  );
  assert.equal(
    webManualChunkName("/repo/node_modules/react-router/index.js", "frontend"),
    "router",
  );
  assert.equal(
    webManualChunkName(
      "/repo/node_modules/@tanstack/react-query/index.js",
      "frontend",
    ),
    "query",
  );
});

test("only obsolete KaTeX font sources removed, WOFF2 and non-KaTeX fonts retained", async () => {
  const { stripLegacyKatexFonts } =
    await import("../../packages/shared-config/stripLegacyKatexFonts.mjs");
  const bundle = {
    "assets/KaTeX_Main.woff2": { type: "asset" },
    "assets/KaTeX_Main.woff": { type: "asset" },
    "assets/KaTeX_Main.ttf": { type: "asset" },
    "assets/application.woff": { type: "asset" },
    "assets/main.css": {
      type: "asset",
      source:
        "@font-face{src:url(KaTeX_Main.woff2) format('woff2'),url(KaTeX_Main.woff) format('woff'),url(KaTeX_Main.ttf) format('truetype')} @font-face{src:url(application.woff) format('woff')}",
    },
  };
  stripLegacyKatexFonts().generateBundle(null, bundle);
  assert.ok(bundle["assets/KaTeX_Main.woff2"]);
  assert.ok(bundle["assets/application.woff"]);
  assert.equal(bundle["assets/KaTeX_Main.woff"], undefined);
  assert.equal(bundle["assets/KaTeX_Main.ttf"], undefined);
  assert.match(bundle["assets/main.css"].source, /KaTeX_Main\.woff2/);
  assert.match(bundle["assets/main.css"].source, /application\.woff/);
  assert.doesNotMatch(
    bundle["assets/main.css"].source,
    /KaTeX_Main\.(woff|ttf)(?!2)/,
  );
});

test("transform skips unrelated CSS and manifest metadata has no removed font references", async () => {
  const { stripLegacyKatexFonts } =
    await import("../../packages/shared-config/stripLegacyKatexFonts.mjs");
  const plugin = stripLegacyKatexFonts();
  const css =
    '@font-face{src:url(fonts/KaTeX_Main.woff2) format("woff2"),url(fonts/KaTeX_Main.woff) format("woff")}';
  assert.equal(plugin.transform(css, "/repo/src/main.css"), undefined);
  const transformed = plugin.transform(
    css,
    "/repo/node_modules/katex/dist/katex.min.css",
  );
  assert.doesNotMatch(transformed.code, /\.woff\)/);
  assert.match(transformed.code, /\.woff2\)/);
  const assets = new Set([
    "KaTeX_Main.woff2",
    "KaTeX_Main.woff",
    "KaTeX_Main.ttf",
    "other.woff",
  ]);
  plugin.generateBundle(null, {
    "main.js": { type: "chunk", viteMetadata: { importedAssets: assets } },
  });
  assert.deepEqual([...assets], ["KaTeX_Main.woff2", "other.woff"]);
});
