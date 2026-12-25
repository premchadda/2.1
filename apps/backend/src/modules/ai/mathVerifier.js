import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VERIFY_SCRIPT = path.join(__dirname, "verify_math.py");
const DEFAULT_TIMEOUT_MS = 4000;
const MAX_ACTIVE_VERIFICATIONS = 2;
const MAX_EXPR_LENGTH = 256;
const MAX_CACHED_RESULTS = 128;
let activeVerifications = 0;
const verificationCache = new Map();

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

  if (lhs.length > MAX_EXPR_LENGTH || rhs.length > MAX_EXPR_LENGTH) {
    return Promise.resolve({
      available: true,
      equivalent: null,
      reason: "invalid_input: Expression exceeds length limit",
    });
  }
  // Only deterministic completed comparisons, not failures or unavailable
  // workers. Formulas/tolerance are bounded and no user context is retained.
  const key = JSON.stringify([lhs, rhs, numericTolerance]);
  const cached = verificationCache.get(key);
  if (cached) {
    verificationCache.delete(key);
    verificationCache.set(key, cached);
    return Promise.resolve({ ...cached });
  }
  if (activeVerifications >= MAX_ACTIVE_VERIFICATIONS) {
    return Promise.resolve({
      available: false,
      equivalent: null,
      reason: "busy",
    });
  }
  activeVerifications++;
  return new Promise((resolve) => {
    const pythonExe = resolvePythonExecutable();
    let stdout = "";
    let settled = false;
    let released = false;
    let timer = null;
    const release = () => {
      if (released) return;
      released = true;
      activeVerifications--;
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (result.available === true && typeof result.equivalent === "boolean") {
        if (verificationCache.size >= MAX_CACHED_RESULTS)
          verificationCache.delete(verificationCache.keys().next().value);
        verificationCache.set(key, { ...result });
      }
      resolve(result);
    };

    let child;
    try {
      child = spawn(pythonExe, [VERIFY_SCRIPT], {
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
    } catch {
      release();
      finish({ available: false, equivalent: null, reason: "spawn_failed" });
      return;
    }

    timer = setTimeout(() => {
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
      if (stdout.length + chunk.length > 8192) {
        child.kill("SIGKILL");
        finish({ available: false, equivalent: null, reason: "output_limit" });
      } else stdout += chunk;
    });

    child.on("error", () => {
      release();
      finish({
        available: false,
        equivalent: null,
        reason: "python_unavailable",
      });
    });

    child.on("close", () => {
      release();
      if (settled) return;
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

    child.stdin.on("error", () => {
      finish({ available: false, equivalent: null, reason: "stdin_failed" });
    });
    try {
      child.stdin.write(JSON.stringify({ lhs, rhs, numericTolerance }));
      child.stdin.end();
    } catch {
      finish({ available: false, equivalent: null, reason: "stdin_failed" });
    }
  });
}
