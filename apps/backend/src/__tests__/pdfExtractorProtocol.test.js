import { execFile } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const run = promisify(execFile);
const parser = fileURLToPath(
  new URL("../modules/ai/extract_pdf.py", import.meta.url),
);

test("PDF parser stdout contains only extracted content, never dependency diagnostics", async () => {
  const dir = await mkdtemp(join(tmpdir(), "trstprep-parser-protocol-"));
  try {
    await mkdir(join(dir, "docling"));
    await writeFile(join(dir,"docling", "__init__.py"), "");
    // The real parser library is optional. Test its subprocess protocol with
    // a deterministic stand-in; separate rehearsal uses the real PDF parser.
    await writeFile(
      join(dir, "docling", "document_converter.py"),
      `import os
print("dependency import diagnostics")
class DocumentConverter:
    def convert(self, filename):
        print("conversion progress diagnostics")
        return self
    @property
    def document(self):
        return self
    def export_to_markdown(self):
        print("export diagnostics")
        return "" if os.environ.get("FIXTURE_EMPTY") == "1" else "Synthetic हिन्दी content"
`,
    );
    const pdf = join(dir, "fixture.pdf");
    await writeFile(pdf, "%PDF");
    const python = process.env.PYTHON_BIN ||
      (process.platform === "win32" ? "python" : "python3");
    for (const blank of [false, true]) {
      const { stdout, stderr } = await run(python, [parser, pdf], {
        env: {
          ...process.env,
          PYTHONPATH: dir,
          FIXTURE_EMPTY: blank ? "1" : "0",
          ALLOW_AGPL_PYMUPDF4LLM: "false",
        },
      });
      expect(stdout.trim()).toBe(blank ? "" : "Synthetic हिन्दी content");
      expect(stderr).toContain("dependency import diagnostics");
      expect(stderr).toContain("conversion progress diagnostics");
      expect(stderr).toContain("export diagnostics");
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
