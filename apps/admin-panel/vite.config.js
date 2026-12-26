import { stripLegacyKatexFonts } from "../../packages/shared-config/stripLegacyKatexFonts.mjs";
import { webManualChunkName } from "../../packages/shared-config/webManualChunks.mjs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { adminShellNavigation } from "./src/shared/lib/pwaNavigation.js";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function suppressProxyErrors() {
  return {
    name: "suppress-proxy-errors",
    configureServer(_server) {
      const originalLog = console.error;
      console.error = (...args) => {
        const msg = args.join(" ");
        if (msg.includes("http proxy error") && msg.includes("ECONNREFUSED"))
          return;
        originalLog.apply(console, args);
      };
      const origWarn = console.warn;
      console.warn = (...args) => {
        const msg = args.join(" ");
        if (msg.includes("http proxy error") && msg.includes("ECONNREFUSED"))
          return;
        origWarn.apply(console, args);
      };
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backendUrl = env.VITE_BACKEND_URL || "http://localhost:5001";
  // Default "/" for dedicated subdomain/port deploys; set VITE_ADMIN_BASE=/admin/
  // when serving behind a single-vhost /admin reverse-proxy subpath.
  const base = env.VITE_ADMIN_BASE || "/";

  return {
    base,
    plugins: [
      suppressProxyErrors(),
      stripLegacyKatexFonts(),
      react(),
      VitePWA({
        // "prompt" instead of "autoUpdate": the panel now owns the update UI
        // (AdminPwaUpdatePrompt) so a reload never interrupts a half-edited
        // form. Registration lives in shared/hooks/usePwaUpdate.js, hence
        // injectRegister: null below.
        registerType: "prompt",
        injectRegister: null,
        // Icons are already precached once via workbox.globPatterns below;
        // disabling plugin-added entries avoids duplicate SW precache URLs.
        includeAssets: [],
        includeManifestIcons: false,
        manifest: {
          id: "/admin",
          name: "Trstprep Admin Dashboard",
          short_name: "Trstprep Admin",
          description: "Trstprep Content Management and Administration Portal",
          theme_color: "#0f172a",
          background_color: "#0f172a",
          display: "standalone",
          orientation: "any",
          scope: "/",
          start_url: "/",
          lang: "en-IN",
          dir: "ltr",
          categories: ["productivity", "utilities"],
          prefer_related_applications: false,
          shortcuts: [
            {
              name: "Terminal Logs",
              short_name: "TLogs",
              description: "Live backend terminal — 10k logs, fullscreen",
              url: "/admin/logs",
              icons: [
                {
                  src: "/icons/icon-192.png",
                  sizes: "192x192",
                  type: "image/png",
                },
              ],
            },
            {
              name: "System Health",
              short_name: "Health",
              description: "Real-time system health monitor",
              url: "/admin/system-health",
              icons: [
                {
                  src: "/icons/icon-192.png",
                  sizes: "192x192",
                  type: "image/png",
                },
              ],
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
          // Reloading online must receive the deployed shell, not the old
          // precached HTML. Retain the matching old shell for offline use.
          // This only changes document requests; update activation, editor
          // consent, and immutable bundled-asset precaching are unchanged.
          navigateFallback: null,
          directoryIndex: null,
          runtimeCaching: [
            adminShellNavigation,
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: "CacheFirst",
              options: {
                cacheName: "google-fonts-cache",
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
                cacheName: "gstatic-fonts-cache",
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
              },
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
    },
    resolve: {
      dedupe: ["react", "react-dom", "react-router-dom", "react-router"],
      alias: {
        "@trstprep/shared-hooks": path.resolve(
          __dirname,
          "../../packages/shared-hooks",
        ),
        "@trstprep/shared-config/ErrorBoundary": path.resolve(
          __dirname,
          "../../packages/shared-config/src/ErrorBoundary.jsx",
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
        "@": path.resolve(__dirname, "./src"),
        "@features": path.resolve(__dirname, "./src/features"),
        "@shared": path.resolve(__dirname, "./src/shared"),
        "@components": path.resolve(__dirname, "./src/shared/components"),
        "@api": path.resolve(__dirname, "./src/shared/api"),
      },
    },
    server: {
      port: 3002,
      strictPort: false,
      proxy: {
        "/api": {
          target: backendUrl,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            proxy.on("error", (err) => {
              if (err.code === "ECONNREFUSED") return;
              console.error("[proxy error]", err);
            });
          },
        },
        "/socket.io": {
          target: backendUrl,
          ws: true,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            proxy.on("error", () => {});
            proxy.on("proxyReqWs", () => {});
          },
        },
        "/assets/avatar": {
          target: backendUrl,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            proxy.on("error", (err) => {
              if (err.code === "ECONNREFUSED") return;
              console.error("[proxy error]", err);
            });
          },
        },
        "/uploads": {
          target: backendUrl,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            proxy.on("error", (err) => {
              if (err.code === "ECONNREFUSED") return;
              console.error("[proxy error]", err);
            });
          },
        },
      },
    },
    build: {
      outDir: "dist",
      sourcemap: false,
      cssMinify: "lightningcss",
      rolldownOptions: {
        output: {
          minify:
            mode === "production"
              ? { compress: { dropConsole: true, dropDebugger: true } }
              : undefined,
          codeSplitting: {
            groups: [
              {
                name: (id) => webManualChunkName(id, "admin-panel"),
              },
            ],
          },
        },
      },
    },
  };
});
