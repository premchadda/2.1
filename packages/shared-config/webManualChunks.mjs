// Build-only classifier used by both Vite configs. Examine the last actual
// node_modules package segment: substring checks for "/react/" also match
// scoped packages such as @xyflow/react, eagerly bundling a whole graph editor.
export function webManualChunkName(id, app) {
  const normalized = id.replace(/\\/g, "/");
  // CSS-only imports (e.g. KaTeX styles) must never force the package's JS
  // into the eager dependency graph via its manual chunk.
  if (/\.css(?:$|\?)/.test(normalized)) return;
  const prefix = "/node_modules/";
  const offset = normalized.lastIndexOf(prefix);
  if (offset < 0) return;
  const segments = normalized.slice(offset + prefix.length).split("/");
  const packageName = segments[0].startsWith("@")
    ? segments.slice(0, 2).join("/")
    : segments[0];
  if (
    ["prop-types", "clsx", "react-is", "react", "react-dom"].includes(
      packageName,
    )
  )
    return "vendor";
  if (packageName === "katex") return "katex";
  if (packageName === "lucide-react" || packageName === "@heroicons/react")
    return app === "admin-panel" ? "icons" : "ui";
  if (packageName === "axios" || packageName === "react-hot-toast")
    return app === "admin-panel" ? "utils" : "vendor";
  if (packageName === "react-router" || packageName === "react-router-dom")
    return app === "admin-panel" ? "vendor" : "router";
  if (app !== "admin-panel") {
    if (
      packageName === "recharts" ||
      packageName.startsWith("d3-") ||
      packageName === "victory-vendor"
    )
      return "recharts";
    if (packageName === "@tanstack/react-query") return "query";
  }
}
