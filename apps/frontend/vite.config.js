import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { isAppShellNavigation } from "./src/shared/lib/pwaNavigation.js";
import { visualizer } from "rollup-plugin-visualizer";
import path from "path";
import { fileURLToPath } from "url";
import {
  discoveryAssetsPlugin,
  resolveSiteOrigin,
} from "./scripts/generate-sitemap.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const TRANSIENT_PROXY_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EHOSTUNREACH",
  "ECONNABORTED",
]);

const isTransientProxyError = (err) => {
  if (!err) return false;
  if (TRANSIENT_PROXY_ERROR_CODES.has(err.code)) return true;
  const message = String(err.message || err);
  return [...TRANSIENT_PROXY_ERROR_CODES].some((code) =>
    message.includes(code),
  );
};

const isTransientProxyLog = (args) => {
  const message = args
    .map((arg) => {
      if (arg instanceof Error) return `${arg.code || ""} ${arg.message || ""}`;
      if (arg && typeof arg === "object")
        return `${arg.code || ""} ${arg.message || ""}`;
      return String(arg);
    })
    .join(" ");

  return (
    (message.includes("http proxy error") ||
      message.includes("ws proxy error") ||
      message.includes("[proxy error]")) &&
    [...TRANSIENT_PROXY_ERROR_CODES].some((code) => message.includes(code))
  );
};

const writeProxyFallbackResponse = (res) => {
  if (
    !res ||
    typeof res.writeHead !== "function" ||
    res.headersSent ||
    res.writableEnded
  ) {
    return false;
  }

  res.writeHead(503, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(
    JSON.stringify({
      success: false,
      message: "Backend temporarily unavailable. Retrying shortly.",
    }),
  );
  return true;
};

const configureResilientProxy = (proxy) => {
  proxy.on("error", (err, _req, res) => {
    if (isTransientProxyError(err)) {
      if (
        !writeProxyFallbackResponse(res) &&
        res &&
        typeof res.destroy === "function"
      ) {
        res.destroy();
      }
      return;
    }

    console.error("[proxy error]", err);
  });
};

function stripLegacyKatexFonts() {
  const legacyFontFile = /(?:^|\/)KaTeX_[^/]+\.(?:woff|ttf)$/;
  const legacyFontSrc =
    /,\s*url\([^)]*KaTeX_[^)]*\.(?:woff|ttf)\)\s*format\(["'](?:woff|truetype)["']\)/g;
  return {
    name: "strip-legacy-katex-fonts",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const [fileName, asset] of Object.entries(bundle)) {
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

function suppressProxyErrors() {
  return {
    name: "suppress-proxy-errors",
    configureServer(_server) {
      if (console.__trstprepProxyErrorsSuppressed) return;
      console.__trstprepProxyErrorsSuppressed = true;

      const originalLog = console.error;
      console.error = (...args) => {
        if (isTransientProxyLog(args)) return;
        originalLog.apply(console, args);
      };
      const origWarn = console.warn;
      console.warn = (...args) => {
        if (isTransientProxyLog(args)) return;
        origWarn.apply(console, args);
      };
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const siteOrigin = resolveSiteOrigin(env.VITE_SITE_URL);
  const backendUrl = env.VITE_BACKEND_URL || "http://localhost:5001";
  // Shared by the dev server and `vite preview` so the production bundle can
  // be exercised against the real API during browser audits.
  const apiProxy = {
    "/api": {
      target: backendUrl,
      changeOrigin: true,
      configure: configureResilientProxy,
      selfHandleResponse: false,
    },
    "/socket.io": {
      target: backendUrl,
      ws: true,
      changeOrigin: true,
      configure: configureResilientProxy,
    },
    "/assets/avatar": {
      target: backendUrl,
      changeOrigin: true,
      configure: configureResilientProxy,
      selfHandleResponse: false,
    },
    "/uploads": {
      target: backendUrl,
      changeOrigin: true,
      configure: configureResilientProxy,
    },
  };

  return {
    clearScreen: false,
    // Only `debugger` is dropped in production. `console` calls are intentionally
    // KEPT: they carry real diagnostics (PWA SW-registration failures, public-settings
    // fallbacks, proxy errors) that are otherwise invisible in deployed browsers.
    // Do not re-add "console" here without routing those calls through a logger first.
    esbuild: mode === "production" ? { drop: ["debugger"] } : undefined,
    define: { "import.meta.env.VITE_SITE_URL": JSON.stringify(siteOrigin) },
    plugins: [
      discoveryAssetsPlugin(siteOrigin),
      stripLegacyKatexFonts(),
      suppressProxyErrors(),
      react(),
      ...(mode === "analyze"
        ? [visualizer({ open: true, filename: "stats.html", gzipSize: true })]
        : []),
      VitePWA({
        // Leave workers waiting until the learner explicitly asks to reload.
        registerType: "prompt",
        // Native registration and update prompts are owned by usePwaUpdate.js.
        injectRegister: null,
        // Icons are already precached once via workbox.globPatterns below;
        // disabling plugin-added entries avoids duplicate SW precache URLs.
        includeAssets: [],
        includeManifestIcons: false,
        manifest: {
          id: "/",
          name: "Trstprep - Exam Prep Platform",
          short_name: "Trstprep",
          description:
            "India's platform for SSC, Railway & Banking exam preparation. Mock tests, practice labs, and study materials.",
          theme_color: "#6366f1",
          background_color: "#ffffff",
          display: "standalone",
          orientation: "portrait",
          scope: "/",
          start_url: "/",
          lang: "en-IN",
          dir: "ltr",
          categories: ["education", "productivity"],
          prefer_related_applications: false,
          shortcuts: [
            {
              name: "Test Series",
              short_name: "Tests",
              description: "Explore full & sectional test series",
              url: "/test-series",
              icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
            },
            {
              name: "Live Tests",
              short_name: "Live",
              description: "Attempt live all-India mock tests",
              url: "/live-tests",
              icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
            },
            {
              name: "Practice Lab",
              short_name: "Practice",
              description: "Topic-wise practice questions",
              url: "/practice",
              icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
            },
            {
              name: "Current Affairs",
              short_name: "GK",
              description: "Daily news & current affairs",
              url: "/current-affairs",
              icons: [{ src: "/icons/icon-192.png", sizes: "192x192" }],
            },
          ],
          icons: [
            {
              src: "/favicon.svg",
              sizes: "any",
              type: "image/svg+xml",
              purpose: "any",
            },
            {
              src: "/icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-192-maskable.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "/icons/icon-512-maskable.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          globPatterns: ["**/*.{js,css,html,svg,png,woff2}"],
          cleanupOutdatedCaches: true,
          // An online document navigation must get the current deployed shell.
          // Do not silently return yesterday's precached index.html on reload.
          // Keep the immutable JS/CSS precache and use the matching shell only
          // when the network is unavailable.
          navigateFallback: null,
          directoryIndex: null,
          runtimeCaching: [
            {
              urlPattern: isAppShellNavigation,
              handler: "NetworkOnly",
              options: {
                fetchOptions: { cache: "no-cache" },
                precacheFallback: { fallbackURL: "/index.html" },
              },
            },
            // 1. Google Fonts Caching (CacheFirst)
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: "CacheFirst",
              options: {
                cacheName: "google-fonts-cache-v2",
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: "CacheFirst",
              options: {
                cacheName: "gstatic-fonts-cache-v2",
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
            },
            // API responses can vary by account/entitlement. Never reuse a
            // response from the previous session in this browser's CacheStorage.
            {
              urlPattern: /\/api(?:\/|$)/i,
              handler: "NetworkOnly",
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
      }),
    ],
    optimizeDeps: {
      exclude: ["@trstprep/shared-config", "@trstprep/shared-hooks"],
      include: ["react", "react-dom", "react-router-dom"],
    },
    resolve: {
      alias: {
        "@trstprep/shared-hooks": path.resolve(
          __dirname,
          "../../packages/shared-hooks",
        ),
        "@trstprep/shared-config$": path.resolve(
          __dirname,
          "../../packages/shared-config/src/index.js",
        ),
        "@trstprep/shared-config": path.resolve(
          __dirname,
          "../../packages/shared-config",
        ),
        dompurify: path.resolve(__dirname, "node_modules/dompurify"),
        "react-hot-toast": path.resolve(
          __dirname,
          "node_modules/react-hot-toast",
        ),
      },
      dedupe: ["react", "react-dom", "react-router-dom", "react-router"],
      extensions: [".js", ".jsx", ".json"],
    },
    server: {
      port: 3000,
      host: true,
      proxy: apiProxy,
    },
    preview: {
      port: 4173,
      host: true,
      proxy: apiProxy,
    },
    build: {
      outDir: "dist",
      sourcemap: mode !== "production",
      cssCodeSplit: true,
      cssMinify: "esbuild",
      rollupOptions: {
        output: {
          manualChunks(id) {
            const normalized = id.replace(/\\/g, "/");
            if (!normalized.includes("/node_modules/")) return;
            if (
              normalized.includes("/prop-types/") ||
              normalized.includes("/clsx/") ||
              normalized.includes("/react-is/")
            ) {
              return "vendor";
            }
            if (
              normalized.includes("/react/") ||
              normalized.includes("/react-dom/") ||
              normalized.includes("/axios/") ||
              normalized.includes("/react-hot-toast/")
            ) {
              return "vendor";
            }
            if (normalized.includes("/react-router")) return "router";
            if (
              normalized.includes("/recharts/") ||
              normalized.includes("/d3-") ||
              normalized.includes("/victory-vendor/")
            ) {
              return "recharts";
            }
            if (normalized.includes("/katex/")) return "katex";
            if (normalized.includes("/@tanstack/react-query/")) return "query";
            if (normalized.includes("/lucide-react/")) return "ui";
          },
        },
      },
    },
  };
});
