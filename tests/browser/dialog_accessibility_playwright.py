"""Real-browser keyboard regression for the shared learner/admin dialog stack.

Run after the frozen workspace install and Playwright Chromium setup:
    python tests/browser/dialog_accessibility_playwright.py
Optional: TRSTPREP_BROWSER_EXECUTABLE=/path/to/chromium
Only renders synthetic fixtures in memory; blocks every network request.
"""
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "apps" / "frontend"
OUT_DIR = ROOT / "Dev Files" / "dialog-browser"

FIXTURE = r'''
import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { DialogSurface } from "@trstprep/shared-hooks/DialogSurface.jsx";
function Fixture() {
  const [outer, setOuter] = useState(false);
  const [inner, setInner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(0);
  return <main>
    <h1>Dialog fixture</h1>
    <button onClick={() => setOuter(true)}>Open</button>
    <button onClick={() => { setOuter(true); setInner(true); }}>Open pair</button>
    <p role="status">Submitted: {submitted}</p>
    {outer && <DialogSurface label="Parent dialog" onDismiss={() => setOuter(false)}>
      <button onClick={() => setInner(true)}>Open child</button>
      <form onSubmit={event => { event.preventDefault(); setSubmitted(v=>v+1); }}>
        <label>Name <input required name="name" /></label>
        <button type="submit">Save</button>
      </form>
      {inner && <DialogSurface label="Child dialog" onDismiss={() => setInner(false)} dismissDisabled={busy}>
        <button data-dialog-initial-focus onClick={() => setBusy(true)}>Start action</button>
        <button onClick={() => setBusy(false)}>Finish action</button>
      </DialogSurface>}
    </DialogSurface>}
  </main>;
}
createRoot(document.getElementById("root")).render(<Fixture />);
'''

# Vite itself depends on esbuild; resolve its pinned installed dependency rather
# than installing an extra package or relying on a global executable.
BUNDLE = r'''
import {createRequire} from "node:module";
import {readFileSync, realpathSync} from "node:fs";
const require = createRequire(process.cwd()+"/package.json");
const viteRequire = createRequire(require.resolve("vite/package.json"));
const {build} = viteRequire("esbuild");
await build({stdin:{contents:readFileSync(0,"utf8"),resolveDir:process.cwd(),loader:"jsx"},
  bundle:true,platform:"browser",format:"iife",jsx:"automatic",outfile:process.argv[1],
  alias:{"@trstprep/shared-hooks/DialogSurface.jsx":realpathSync(require.resolve("@trstprep/shared-hooks/DialogSurface.jsx"))},
  nodePaths:[process.cwd()+"/node_modules"],
  define:{"process.env.NODE_ENV":"\"production\""}});
'''


def verify(page):
    opener = page.get_by_role("button", name="Open", exact=True)
    pair = page.get_by_role("button", name="Open pair", exact=True)
    opener.click()
    parent = page.get_by_role("dialog", name="Parent dialog")
    expect(parent).to_have_attribute("aria-modal", "true")
    entry = parent.get_by_role("button", name="Open child")
    expect(entry).to_be_focused()
    page.keyboard.press("Shift+Tab")
    save = parent.get_by_role("button", name="Save")
    expect(save).to_be_focused()
    page.keyboard.press("Tab")
    expect(entry).to_be_focused()
    parent.get_by_role("textbox", name="Name").fill("Synthetic")
    save.click()
    expect(page.get_by_role("status")).to_have_text("Submitted: 1")
    entry.click()
    child = page.get_by_role("dialog", name="Child dialog")
    expect(child).to_have_attribute("aria-modal", "true")
    start = child.get_by_role("button", name="Start action")
    finish = child.get_by_role("button", name="Finish action")
    expect(start).to_be_focused()
    page.keyboard.press("Shift+Tab")
    expect(finish).to_be_focused()
    page.keyboard.press("Tab")
    expect(start).to_be_focused()
    # Programmatic outside focus must also be redirected to the topmost modal.
    opener.evaluate("el => el.focus()")
    expect(start).to_be_focused()
    start.click()
    page.keyboard.press("Escape")
    expect(child).to_be_visible()
    expect(parent).to_be_visible()
    finish.click()
    page.keyboard.press("Escape")
    expect(child).to_have_count(0)
    expect(entry).to_be_focused()
    page.keyboard.press("Escape")
    expect(parent).to_have_count(0)
    expect(opener).to_be_focused()
    # Regression: descendant effects run before ancestor effects if both mount.
    pair.click()
    expect(start).to_be_focused()
    page.keyboard.press("Escape")
    expect(entry).to_be_focused()
    page.keyboard.press("Escape")
    expect(pair).to_be_focused()
    assert page.evaluate("document.body.style.overflow") == "auto"


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=OUT_DIR) as tmp:
        bundle = Path(tmp) / "fixture.js"
        subprocess.run(["node", "--input-type=module", "-e", BUNDLE, str(bundle)],
                       input=FIXTURE, text=True, cwd=FRONTEND, check=True)
        with sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=os.environ.get("TRSTPREP_BROWSER_EXECUTABLE") or None)
            print(f"Chromium {browser.version}")
            for name, size in [("mobile", {"width": 375, "height": 667}),
                               ("desktop", {"width": 1280, "height": 800})]:
                context = browser.new_context(viewport=size, service_workers="block")
                context.route("**/*", lambda route: route.abort())
                page = context.new_page()
                errors = []
                page.on("pageerror", lambda exc: errors.append(str(exc)))
                page.set_content('<!doctype html><html lang="en"><head><title>Dialog fixture</title></head><body style="overflow:auto"><div id="root"></div></body></html>')
                page.add_script_tag(path=bundle)
                verify(page)
                assert not errors, errors
                print(f"{name}: PASS: names, Tab/Shift+Tab, background focus, nested Escape, busy guard, form submission, parent/simultaneous restoration and scroll")
                context.close()
            browser.close()


if __name__ == "__main__":
    main()
