#!/usr/bin/env node
/**
 * Measure built Vite web bundles, offline and without modifying artifacts.
 *
 * Build the two web apps, then run from any directory:
 *   node scripts/measure-web-bundles.mjs
 *   node scripts/measure-web-bundles.mjs --app frontend
 *   node scripts/measure-web-bundles.mjs --frontend-dist /path/to/dist
 *
 * JSON output uses bytes, gzip level 9 and Brotli quality 11. Compressed totals
 * sum independently compressed files (not a concatenated archive). "assets"
 * covers JS/CSS under dist/assets; "dist" also includes root service workers
 * and other emitted JS/CSS. HTML-referenced counts are a deduplicated static
 * entry/preload/stylesheet baseline, not a network waterfall or a CWV claim.
 * External URLs, dynamic imports not explicitly preloaded, fonts and images
 * are excluded from that JS/CSS baseline. Workbox precache is a separate raw
 * size inventory (if its generated sw.js exists), never executed.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const EMPTY = () => ({ raw: 0, gzip: 0, brotli: 0 });
const assetType = (file) =>
  /\.(?:js|mjs|cjs)$/i.test(file) ? "js" : /\.css$/i.test(file) ? "css" : null;

function inventory(root, dir = root, files = new Map()) {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const filename = join(dir, item.name);
    if (item.isDirectory()) inventory(root, filename, files);
    else if (item.isFile()) {
      // Deliberately ignore symlinks; never walk outside the output tree.
      files.set(relative(root, filename).split(sep).join("/"), {
        filename,
        raw: statSync(filename).size,
      });
    }
  }
  return files;
}

function sizes(filename) {
  const bytes = readFileSync(filename);
  return {
    raw: bytes.length,
    gzip: gzipSync(bytes, { level: 9 }).length,
    brotli: brotliCompressSync(bytes, {
      params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  };
}

function sum(entries) {
  const total = EMPTY();
  for (const entry of entries) {
    for (const k of Object.keys(total)) total[k] += entry[k];
  }
  return total;
}

function byType(entries) {
  return {
    js: sum(entries.filter((entry) => entry.type === "js")),
    css: sum(entries.filter((entry) => entry.type === "css")),
    total: sum(entries),
    fileCount: entries.length,
  };
}

// Resolve Vite's default root-relative or relative output URLs locally,
// removing query/hash cache-busters. Never open external URLs.
function reference(url) {
  const value = String(url).trim();
  if (!value || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(value)) {
    return { remote: true, url: value };
  }
  try {
    const pathname = new URL(value, "https://vite-output.invalid/").pathname;
    return {
      path: decodeURIComponent(pathname).replace(/^\/+/, ""),
      url: value,
    };
  } catch {
    return { path: null, url: value };
  }
}

function attributes(tag) {
  return Object.fromEntries(
    [
      ...tag.matchAll(
        /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g,
      ),
    ]
      .slice(1)
      .map((match) => [
        match[1].toLowerCase(),
        match[2] ?? match[3] ?? match[4] ?? "",
      ]),
  );
}

export function measureWebBundle(distPath) {
  const root = resolve(distPath);
  const files = inventory(root);
  if (!files.has("index.html"))
    throw new Error(
      `Missing ${join(root, "index.html")}; build this app first`,
    );
  const assets = new Map();
  for (const [path, file] of files) {
    const type = assetType(path);
    if (type) assets.set(path, { path, type, ...sizes(file.filename) });
  }

  const critical = new Map();
  const external = new Set();
  const unresolved = new Set();
  const html = readFileSync(files.get("index.html").filename, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/(<script\b[^>]*>)[\s\S]*?<\/script\s*>/gi, "$1</script>");
  for (const [tag, tagName] of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attrs = attributes(tag);
    const rel = (attrs.rel ?? "").toLowerCase().split(/\s+/);
    const script = tagName.toLowerCase() === "script";
    const kind = script
      ? "script"
      : rel.includes("stylesheet")
        ? "stylesheet"
        : rel.includes("modulepreload")
          ? "modulepreload"
          : rel.includes("preload") &&
              ["script", "style"].includes(attrs.as?.toLowerCase())
            ? "preload"
            : null;
    const url = script ? attrs.src : attrs.href;
    if (!kind || !url) continue;
    const ref = reference(url);
    if (ref.remote) {
      external.add(ref.url);
      continue;
    }
    const asset = assets.get(ref.path);
    if (!asset) {
      unresolved.add(ref.url);
      continue;
    }
    if (!critical.has(ref.path))
      critical.set(ref.path, { ...asset, kinds: [] });
    const entry = critical.get(ref.path);
    if (!entry.kinds.includes(kind)) entry.kinds.push(kind);
  }

  let precache = null;
  if (files.has("sw.js")) {
    const source = readFileSync(files.get("sw.js").filename, "utf8");
    // Workbox generateSW emits literal URL entries. This is deliberately a
    // text-only inventory, not evaluation of generated or imported scripts.
    const refs = new Set(
      [...source.matchAll(/(?:\burl|["']url["'])\s*:\s*["']([^"']+)["']/g)].map(
        (match) => match[1],
      ),
    );
    const found = new Set();
    const missing = new Set();
    const remote = new Set();
    for (const url of refs) {
      const ref = reference(url);
      if (ref.remote) remote.add(ref.url);
      else if (files.has(ref.path)) found.add(ref.path);
      else missing.add(ref.url);
    }
    precache = {
      localFileCount: found.size,
      raw: [...found].reduce((n, path) => n + files.get(path).raw, 0),
      unresolved: [...missing],
      external: [...remote],
    };
  }

  const entries = [...assets.values()];
  const initial = [...critical.values()];
  return {
    distPath: root,
    assets: byType(entries.filter((entry) => entry.path.startsWith("assets/"))),
    dist: byType(entries),
    initialHtml: {
      ...byType(initial),
      entries: initial,
      unresolved: [...unresolved],
      external: [...external],
    },
    precache,
  };
}

function main() {
  const { values } = parseArgs({
    options: {
      app: { type: "string", default: "both" },
      "frontend-dist": { type: "string" },
      "admin-dist": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "Usage: node scripts/measure-web-bundles.mjs [--app frontend|admin-panel|both] [--frontend-dist PATH] [--admin-dist PATH]",
    );
    return;
  }
  if (!["frontend", "admin-panel", "both"].includes(values.app))
    throw new Error("Invalid --app: choose frontend, admin-panel or both");
  const apps = {};
  if (values.app !== "admin-panel")
    apps.frontend = measureWebBundle(
      values["frontend-dist"] ?? join(REPO_ROOT, "apps/frontend/dist"),
    );
  if (values.app !== "frontend")
    apps["admin-panel"] = measureWebBundle(
      values["admin-dist"] ?? join(REPO_ROOT, "apps/admin-panel/dist"),
    );
  console.log(
    JSON.stringify(
      {
        units: "bytes",
        compression: { gzipLevel: 9, brotliQuality: 11 },
        apps,
      },
      null,
      2,
    ),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main();
  } catch (error) {
    console.error(`[measure-web-bundles] ${error.message}`);
    process.exitCode = 1;
  }
}
