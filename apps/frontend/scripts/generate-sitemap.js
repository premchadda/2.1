import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The stable student deployment; preview-specific VERCEL_URL must not
// become the canonical host. VITE_SITE_URL can select a configured apex.
export const DEFAULT_SITE_ORIGIN = "https://trstprep.vercel.app";

export function resolveSiteOrigin(siteUrl) {
  const url = new URL(siteUrl?.trim() || DEFAULT_SITE_ORIGIN);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("VITE_SITE_URL must be an HTTPS origin with no path, query, or credentials");
  }
  return url.origin;
}

// Only public, indexable pages. Auth flows and the private dashboard are
// intentionally absent.
const publicRoutes = [
  "/", "/about", "/blog", "/contact", "/faq", "/terms", "/privacy", "/refund",
  "/exams", "/tests", "/live-tests", "/pass",
];

export function makeDiscoveryAssets(siteOrigin) {
  const locs = publicRoutes.map((route) => `  <url><loc>${siteOrigin}${route}</loc></url>`);
  const sitemap = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...locs,
    "</urlset>",
    "",
  ].join("\n");

  return {
    "sitemap.xml": sitemap,
    "robots.txt": [
      "User-agent: *",
      "Disallow: /admin",
      "Disallow: /api",
      "Disallow: /dashboard",
      "",
      `Sitemap: ${siteOrigin}/sitemap.xml`,
      "",
    ].join("\n"),
    ".well-known/security.txt": [
      `Contact: ${siteOrigin}/contact`,
      "Expires: 2027-11-13T00:00:00Z",
      "Preferred-Languages: en",
      `Canonical: ${siteOrigin}/.well-known/security.txt`,
      "",
    ].join("\n"),
  };
}

export function discoveryAssetsPlugin(siteOrigin) {
  return {
    name: "trstprep-discovery-assets",
    apply: "build",
    transformIndexHtml(html) {
      return html.replaceAll("https://trstprep.com", siteOrigin);
    },
    generateBundle() {
      const assets = makeDiscoveryAssets(siteOrigin);
      // Vercel resolves the explicit well-known rewrite to this visible asset.
      assets["security.txt"] = assets[".well-known/security.txt"];
      for (const [fileName, source] of Object.entries(assets)) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}

const entry = fileURLToPath(import.meta.url);
if (process.argv[1] && resolve(process.argv[1]) === entry) {
  const output = resolve(process.argv[2] || resolve(dirname(entry), "../dist"));
  for (const [fileName, source] of Object.entries(
    makeDiscoveryAssets(resolveSiteOrigin(process.env.VITE_SITE_URL)),
  )) {
    const filename = resolve(output, fileName);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, source);
  }
}
