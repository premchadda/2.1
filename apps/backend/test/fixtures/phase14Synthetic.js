// Public, deterministic smoke fixture. It contains no exam content. Generate
// the eight bundles by exercising the real extractor/combiner as CI would.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function createPhase14SyntheticFixture(repoRoot) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "trstprep-phase14-"));
  const sourceDir = path.join(tempDir, "html");
  const contentDir = path.join(tempDir, "bundles");
  fs.mkdirSync(sourceDir);

  try {
    for (const level of ["10th", "12th", "Graduate"]) {
      for (const subject of ["Reasoning", "GS", "Maths", "English"]) {
        const mocks = Array.from({ length: 9 }, (_, mock) =>
          Array.from({ length: 25 }, (_, q) => {
            // Exercise known literal-delimiter positions without reproducing
            // the original question text or answer options.
            const textCipher =
              subject === "Reasoning" &&
              ((level === "10th" && mock === 0 && q === 9) ||
                (level === "12th" && mock === 7 && q === 23) ||
                (level === "Graduate" && mock === 7 && q === 6));
            const optionCipher =
              subject === "Reasoning" &&
              ((level === "10th" && mock === 2 && q === 19) ||
                (level === "Graduate" && mock === 7 && q === 5));
            const text = textCipher ? "Symbol A \\$ B" : "Synthetic $x+1$";
            const options = [
              optionCipher ? "Symbol \\$" : "One",
              "Two",
              "Three",
              "Four",
            ];
            return {
              en: { q: text, o: options },
              hi: { q: text, o: options },
              ...(subject === "Maths" ? { hx: { q: text, o: options } } : {}),
              a: q % 4,
            };
          }),
        );
        fs.writeFileSync(
          path.join(sourceDir, `synthetic_${level}_${subject}_.html`),
          `const EXAM={};\nconst MOCKS=${JSON.stringify(mocks)};\n`,
        );
      }
    }

    const env = {
      ...process.env,
      TRSTPREP_PHASE14_SOURCE_DIR: sourceDir,
      TRSTPREP_PHASE14_CONTENT_DIR: contentDir,
    };
    for (const script of ["phase14-extract.cjs", "phase14-combine.cjs"]) {
      execFileSync(process.execPath, [path.join(repoRoot, "scripts", script)], {
        cwd: repoRoot,
        env,
        timeout: 15000,
        stdio: "pipe",
      });
    }

    const sizeMb = (filename) =>
      (fs.statSync(path.join(contentDir, filename)).size / 1e6).toFixed(2);
    fs.writeFileSync(
      path.join(contentDir, "README.md"),
      [
        "# Synthetic Phase-14 fixture (not actual examination content)",
        "Series: ssc-selection-post-2027; PYPs",
        `- \`p14-ALL-full-tests.json\`: ${sizeMb("p14-ALL-full-tests.json")} MB`,
        `- \`p14-ALL-sectional-tests.json\`: ${sizeMb("p14-ALL-sectional-tests.json")} MB`,
      ].join("\n"),
    );
    return {
      contentDir,
      cleanup: () => fs.rmSync(tempDir, { recursive: true, force: true }),
    };
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
}
