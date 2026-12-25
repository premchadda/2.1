"""
Browser-level layout test for the shared question surfaces (Phase 10, Item 14).

Serves a fixture page through the real Vite dev server and drives it with
Playwright Chromium at mobile (375), tablet (768) and desktop (1280) widths.
Asserts the shared PassagePanel / QuestionDirections render cloze blanks and
Hindi content, and that no horizontal overflow occurs at any width.

Run: python tests/browser/question_surfaces_playwright.py
"""

import os
import socket
import subprocess
import sys
import time
import urllib.request
from urllib.parse import urlsplit
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "apps" / "frontend"
FIXTURE = FRONTEND / "__playwright_fixture.html"
FIXTURE_JS = FRONTEND / "src" / "__playwright_fixture.js"
PW_CONFIG = FRONTEND / "vite.playwright.config.js"
OUT_DIR = ROOT / "Dev Files" / "phase10-audit" / "playwright"
PORT = 5199

FIXTURE_JS_TEXT = """
import React from "react";
import { createRoot } from "react-dom/client";
import PassagePanel from "./shared/components/PassagePanel.jsx";
import QuestionDirections from "./shared/components/QuestionDirections.jsx";
import "./styles/tokens.css";
import "./styles/index.css";
import "./styles/components.css";
import "./styles/layout.css";
import "./styles/animations.css";
import "./styles/responsive.css";

const passage = 'The quick {{blank:1}} fox jumps over {{blank:2}} dogs.';
const passageHi = 'तेज़ {{blank:1}} लोमड़ी कूदती है।';
const App = () => {
  const [language, setLanguage] = React.useState("en");
  return React.createElement(
    "main",
    { style: { maxWidth: "960px", margin: "0 auto", padding: "16px" } },
    React.createElement("button", { onClick: () => setLanguage("hi") }, "Hindi"),
    React.createElement(PassagePanel, {
      passage,
      passageHi,
      language,
      title: "Passage 1",
      defaultOpen: true,
    }),
    React.createElement(QuestionDirections, {
      directions: "Choose the correct option.",
      directionsHi: "सही विकल्प चुनें।",
      language,
    }),
    React.createElement("p", null, "Fill the blank: The quick {{blank:1}} fox.")
  );
};
createRoot(document.getElementById("root")).render(React.createElement(App));
window.__fixtureReady = true;
"""

FIXTURE_HTML = """<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Question surfaces fixture</title>
    <script>
      window.$RefreshReg$ = () => {};
      window.$RefreshSig$ = () => (type) => type;
    </script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/__playwright_fixture.js"></script>
  </body>
</html>
"""

PW_VITE_CONFIG = """import react from "@vitejs/plugin-react";
import baseConfig from "./vite.config.js";

export default ({ mode }) => {
  const base =
    typeof baseConfig === "function"
      ? baseConfig({ mode: mode || "development", command: "serve", isSsrBuild: false })
      : baseConfig;
  const plugins = (base.plugins || []).map((plugin) => {
    const resolved = Array.isArray(plugin) ? plugin[0] : plugin;
    const name = resolved?.name || "";
    if (name.includes("react")) return react({ fastRefresh: false });
    return plugin;
  });
  return {
    ...base,
    plugins,
    cacheDir: "../../Dev Files/phase10-audit/.vite-browser-fixture",
    server: {
      ...(base.server || {}),
      host: "127.0.0.1",
      port: 5199,
      strictPort: true,
      proxy: {}, // No backend or production services in this fixture.
    },
  };
};
"""

def wait_for_port(port: int, timeout: float = 60.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=1):
                return True
        except OSError:
            time.sleep(0.5)
    return False


def main() -> int:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    from playwright.sync_api import sync_playwright

    # Never overwrite developer files, or connect to another local Vite server.
    for path in (FIXTURE, FIXTURE_JS, PW_CONFIG):
        if path.exists():
            raise RuntimeError(f"Fixture path already exists: {path}")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", PORT))
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    FIXTURE.write_text(FIXTURE_HTML, encoding="utf-8")
    FIXTURE_JS.write_text(FIXTURE_JS_TEXT, encoding="utf-8")
    PW_CONFIG.write_text(PW_VITE_CONFIG, encoding="utf-8")
    import shutil

    node_exe = shutil.which("node")
    vite_bin = FRONTEND / "node_modules" / "vite" / "bin" / "vite.js"
    if node_exe and vite_bin.exists():
        server_cmd = [node_exe, str(vite_bin), "--config", "vite.playwright.config.js", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"]
        server_cwd = str(FRONTEND)
    else:
        pnpm = shutil.which("pnpm.cmd") or shutil.which("pnpm")
        server_cmd = [pnpm, "--filter", "trstprep-frontend", "exec", "vite", "--config", "vite.playwright.config.js", "--host", "127.0.0.1", "--port", str(PORT), "--strictPort"]
        server_cwd = str(ROOT)
    server = subprocess.Popen(
        server_cmd,
        cwd=server_cwd,
        # Preserve logs and avoid blocking on a full unread stdout pipe.
        stdout=sys.stdout,
        stderr=subprocess.STDOUT,
        text=True,
        env={**os.environ, "VITE_BACKEND_URL": "http://127.0.0.1:1", "VITE_SITE_URL": "https://fixture.invalid"},
    )
    failures = []
    try:
        if not wait_for_port(PORT):
            print("VERDICT: FAIL - vite dev server did not start")
            return 1
        for _ in range(20):
            try:
                with urllib.request.urlopen(
                    f"http://127.0.0.1:{PORT}/__playwright_fixture.html", timeout=5
                ) as resp:
                    if resp.status == 200:
                        break
            except Exception:
                time.sleep(0.5)
        else:
            raise RuntimeError("Vite did not serve the disposable fixture")
        if server.poll() is not None:
            raise RuntimeError("Vite process stopped")

        viewports = [
            ("mobile", {"width": 375, "height": 667}),
            ("tablet", {"width": 768, "height": 1024}),
            ("desktop", {"width": 1280, "height": 800}),
        ]
        with sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=os.environ.get("TRSTPREP_BROWSER_EXECUTABLE") or None,
            )
            origin = f"http://127.0.0.1:{PORT}"
            def local_only(route):
                url = urlsplit(route.request.url)
                if f"{url.scheme}://{url.netloc}" == origin and not url.path.startswith(
                    ("/api/", "/socket.io/", "/uploads/", "/assets/avatar/")
                ):
                    route.continue_()
                else:
                    route.abort()
            for name, viewport in viewports:
                context = browser.new_context(viewport=viewport, service_workers="block")
                context.route("**/*", local_only)
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                page.goto(
                    f"http://127.0.0.1:{PORT}/__playwright_fixture.html",
                    wait_until="domcontentloaded",
                    timeout=60000,
                )
                page.wait_for_function("window.__fixtureReady === true", timeout=30000)
                # createRoot schedules rendering; explicitly wait for committed DOM.
                page.get_by_role("button", name="Passage 1").wait_for(timeout=30000)
                page.get_by_text("Choose the correct option.", exact=True).wait_for(timeout=30000)
                body_text = page.inner_text("body")
                checks = {
                    "passage": "quick" in body_text,
                    "cloze": "(1)" in body_text and "______" in body_text,
                    "directions": "directions:" in body_text.casefold() and "Choose the correct option." in body_text,
                    "no_pageerror": not errors,
                }
                overflow = page.evaluate(
                    "document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1"
                )
                checks["no_horizontal_overflow"] = bool(overflow)
                passage = page.get_by_role("button", name="Passage 1")
                passage.click()
                checks["passage_collapses"] = passage.get_attribute("aria-expanded") == "false"
                passage.click()
                checks["passage_expands"] = passage.get_attribute("aria-expanded") == "true"
                page.get_by_role("button", name="Hindi").click()
                page.get_by_text("सही विकल्प चुनें।", exact=True).wait_for(timeout=30000)
                hindi_text = page.inner_text("body")
                checks["hindi"] = "लोमड़ी" in hindi_text and "निर्देश" in hindi_text
                checks["no_pageerror"] = not errors
                shot = OUT_DIR / f"question-surfaces-{name}.png"
                page.screenshot(path=str(shot), full_page=True)
                status = "PASS" if all(checks.values()) else "FAIL"
                print(f"{name}: {status} checks={checks}")
                if status == "FAIL":
                    failures.append(name)
                    for e in errors[:3]:
                        print("  pageerror:", e)
                context.close()
            browser.close()
    finally:
        server.terminate()
        try:
            server.wait(timeout=10)
        except subprocess.TimeoutExpired:
            server.kill()
        FIXTURE.unlink(missing_ok=True)
        FIXTURE_JS.unlink(missing_ok=True)
        PW_CONFIG.unlink(missing_ok=True)

    if failures:
        print("VERDICT: FAIL", failures)
        return 1
    print("VERDICT: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
