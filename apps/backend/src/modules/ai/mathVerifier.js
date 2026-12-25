import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERIFY_SCRIPT = path.join(__dirname, "verify_math.py");
const DEFAULT_TIMEOUT_MS = 4000;

function resolvePythonExecutable() {
  const candidates = [
    process.env.PYTHON_BIN,
    path.resolve(__dirname, "../../../../../.venv/Scripts/python.exe"),
    path.resolve(__dirname, "../../../../../.venv/bin/python"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return process.platform === "win32" ? "python" : "python3";
}

/**
 * Verify mathematical equivalence of two expressions via optional SymPy helper.
 * Always resolves cleanly — returns `{ available: false, equivalent: null }`
 * when Python/SymPy is unavailable or times out.
 */
export function verifyMathEquivalence(lhs, rhs, options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs)
    ? Math.max(500, Math.min(10000, options.timeoutMs))
    : DEFAULT_TIMEOUT_MS;
  const numericTolerance = Number.isFinite(options.numericTolerance)
    ? options.numericTolerance
    : 1e-6;

  if (!lhs || !rhs || typeof lhs !== "string" || typeof rhs !== "string") {
    return Promise.resolve({
      available: true,
      equivalent: null,
      reason: "invalid_input",
    });
  }

  return new Promise((resolve) => {
    const pythonExe = resolvePythonExecutable();
    let stdout = "";
    let settled = false;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    let child;
    try {
      child = spawn(pythonExe, [VERIFY_SCRIPT], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
    } catch {
      finish({ available: false, equivalent: null, reason: "spawn_failed" });
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      finish({ available: false, equivalent: null, reason: "timeout" });
    }, timeoutMs);
    timer.unref?.();

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (stdout.length < 8192) stdout += chunk;
    });

    child.on("error", () => {
      finish({
        available: false,
        equivalent: null,
        reason: "python_unavailable",
      });
    });

    child.on("close", () => {
      if (!stdout.trim()) {
        finish({ available: false, equivalent: null, reason: "empty_output" });
        return;
      }
      try {
        finish(JSON.parse(stdout.trim()));
      } catch {
        finish({ available: false, equivalent: null, reason: "invalid_json" });
      }
    });

    try {
      child.stdin.write(JSON.stringify({ lhs, rhs, numericTolerance }));
      child.stdin.end();
    } catch {
      finish({ available: false, equivalent: null, reason: "stdin_failed" });
    }
  });
}
