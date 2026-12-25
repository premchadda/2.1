#!/usr/bin/env node
/**
 * tests/e2e/runner.js
 * Master CLI test runner and reporter for the Trstprep V2.1 4-Tier E2E Test Suite.
 */

import { devOutputPath } from "../../scripts/lib/dev-files.cjs";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { register } from "node:module";

// Register JSX and asset loader hook for Node 24 ESM component testing
const loaderPath = path.resolve(
  process.cwd(),
  "tests/e2e/harness/jsxLoader.mjs",
);
if (fs.existsSync(loaderPath) && !globalThis.__JSX_LOADER_REGISTERED__) {
  globalThis.__JSX_LOADER_REGISTERED__ = true;
  try {
    register(pathToFileURL(loaderPath).href, import.meta.url);
  } catch {}
}

// Track BroadcastChannel instances created by frontend modules in Node (e.g.
// csrf-token-store.js opens a module-scoped channel whose MessagePort keeps
// the event loop alive) so teardown can close them cleanly.
const openBroadcastChannels = new Set();
if (typeof globalThis.BroadcastChannel === "function") {
  const NativeBroadcastChannel = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class TrackedBroadcastChannel extends (
    NativeBroadcastChannel
  ) {
    constructor(...args) {
      super(...args);
      openBroadcastChannels.add(this);
    }
    close() {
      openBroadcastChannels.delete(this);
      return super.close();
    }
  };
}

import { resetRegistry, runSuites } from "./harness/testContext.js";
import {
  ensureLiveTestServer,
  stopLiveTestServer,
} from "./harness/testServer.js";
import { apiClient } from "./harness/apiClient.js";

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  blue: "\x1b[34m",
  magenta: "\x1b[35m",
  cyan: "\x1b[36m",
  white: "\x1b[37m",
  bgRed: "\x1b[41m",
  bgGreen: "\x1b[42m",
};

function parseArgs() {
  const args = process.argv.slice(2);
  const options = {
    tier: null,
    feature: null,
    all: false,
    bail: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--all") {
      options.all = true;
    } else if (arg === "--bail") {
      options.bail = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg === "--tier" && args[i + 1]) {
      options.tier = args[++i].trim();
    } else if (arg.startsWith("--tier=")) {
      options.tier = arg.slice("--tier=".length).trim();
    } else if (arg === "--feature" && args[i + 1]) {
      let rawFeat = args[++i].trim().toUpperCase();
      if (/^\d+$/.test(rawFeat)) {
        rawFeat = `F${rawFeat}`;
      }
      options.feature = rawFeat;
    } else if (arg.startsWith("--feature=")) {
      let rawFeat = arg.slice("--feature=".length).trim().toUpperCase();
      if (/^\d+$/.test(rawFeat)) {
        rawFeat = `F${rawFeat}`;
      }
      options.feature = rawFeat;
    }
  }

  // Default to all if no tier or feature is specified
  if (!options.tier && !options.feature) {
    options.all = true;
  }

  return options;
}

function printHelp() {
  console.log(`
${ANSI.bold}Trstprep V2.1 Unified E2E Test Runner${ANSI.reset}

Usage:
  node tests/e2e/runner.js [options]

Options:
  --tier=1|2|3|4     Execute only test suites belonging to the given tier
  --feature=F<N>     Filter execution to suites matching a specific feature (e.g. --feature=F1, --feature=F11)
  --all              Run full test suite across all 4 tiers (default)
  --bail             Abort immediately upon encountering the first test failure
  --json             Emit structured execution report to Dev Files/audits/e2e-report.json
  --help, -h         Display this help message

Examples:
  node tests/e2e/runner.js --tier=1
  node tests/e2e/runner.js --feature=F4
  node tests/e2e/runner.js --tier=2 --bail
  node tests/e2e/runner.js --all --json
`);
}

function findTestFiles(tiersDir, options) {
  const files = [];

  const tierDirs = [
    { tier: "1", dir: "tier1_contracts" },
    { tier: "2", dir: "tier2_edge_cases" },
    { tier: "3", dir: "tier3_cross_feature" },
    { tier: "4", dir: "tier4_user_journeys" },
  ];

  for (const t of tierDirs) {
    if (options.tier && options.tier !== t.tier) {
      continue;
    }
    const fullDirPath = path.resolve(tiersDir, t.dir);
    if (!fs.existsSync(fullDirPath)) continue;

    const entries = fs
      .readdirSync(fullDirPath)
      .filter((f) => f.endsWith(".test.js") || f.endsWith(".test.mjs"));

    for (const file of entries) {
      if (options.feature) {
        // e.g. feature=F1 matches tier1_f1_...
        const featLower = options.feature.toLowerCase();
        if (!file.toLowerCase().includes(`_${featLower}_`)) {
          continue;
        }
      }
      files.push({
        tier: t.tier,
        tierName: t.dir,
        fileName: file,
        fullPath: path.resolve(fullDirPath, file),
      });
    }
  }

  return files;
}

async function main() {
  const options = parseArgs();
  if (options.help) {
    printHelp();
    process.exit(0);
  }

  console.log(
    `\n${ANSI.bold}${ANSI.cyan}======================================================${ANSI.reset}`,
  );
  console.log(
    `${ANSI.bold}${ANSI.cyan}🧪 TRSTPREP V2.1 E2E TEST SUITE RUNNER${ANSI.reset}`,
  );
  console.log(
    `${ANSI.bold}${ANSI.cyan}======================================================${ANSI.reset}`,
  );
  console.log(
    `${ANSI.dim}Filters: Tier=${options.tier || "ALL"}, Feature=${options.feature || "ALL"}, Bail=${options.bail}, JSON=${options.json}${ANSI.reset}\n`,
  );

  const tiersDir = path.resolve(process.cwd(), "tests/e2e/tiers");
  const testFiles = findTestFiles(tiersDir, options);

  if (testFiles.length === 0) {
    console.error(
      `\n${ANSI.bold}${ANSI.red}❌ Error: No test files found matching criteria.${ANSI.reset}`,
    );
    console.error(
      `   Provided filter: tier=${options.tier || "ALL"}, feature=${options.feature || "ALL"}\n`,
    );
    process.exit(1);
  }

  console.log(
    `${ANSI.bold}Discovered ${testFiles.length} test suite files:${ANSI.reset}`,
  );
  testFiles.forEach((f, idx) => {
    console.log(
      `  ${ANSI.dim}${String(idx + 1).padStart(2, " ")}.${ANSI.reset} [Tier ${f.tier}] ${f.fileName}`,
    );
  });
  console.log();

  let exitCode = 1;
  let loadFailed = false;
  try {
    const liveUrl = await ensureLiveTestServer();
    apiClient.setBaseUrl(liveUrl);
    console.log(
      `${ANSI.cyan}⚡ Live backend API active at: ${liveUrl}${ANSI.reset}\n`,
    );

    resetRegistry();

    // Dynamically load each test suite file
    for (const file of testFiles) {
      try {
        await import(pathToFileURL(file.fullPath).href);
      } catch (importErr) {
        console.error(
          `${ANSI.red}❌ Failed to load test suite ${file.fileName}:${ANSI.reset}`,
          importErr,
        );
        loadFailed = true;
        break;
      }
    }

    if (!loadFailed) {
      let lastSuiteName = "";
      const results = await runSuites({
        bail: options.bail,
        onTestResult: (tResult) => {
          if (tResult.suiteName !== lastSuiteName) {
            lastSuiteName = tResult.suiteName;
            console.log(
              `\n${ANSI.bold}${ANSI.blue}▶ ${lastSuiteName}${ANSI.reset}`,
            );
          }
          if (tResult.passed) {
            console.log(
              `  ${ANSI.green}✓${ANSI.reset} ${tResult.name} ${ANSI.dim}(${tResult.durationMs}ms)${ANSI.reset}`,
            );
          } else {
            console.log(
              `  ${ANSI.red}✗ ${tResult.name}${ANSI.reset} ${ANSI.dim}(${tResult.durationMs}ms)${ANSI.reset}`,
            );
            if (tResult.error) {
              console.log(
                `    ${ANSI.red}${tResult.error.message}${ANSI.reset}`,
              );
            }
          }
        },
      });

      console.log(
        `\n${ANSI.bold}------------------------------------------------------${ANSI.reset}`,
      );
      console.log(`${ANSI.bold}TEST EXECUTION SUMMARY:${ANSI.reset}`);
      console.log(
        `  Total Tests Run:  ${ANSI.bold}${results.total}${ANSI.reset}`,
      );
      console.log(
        `  Passed:           ${ANSI.green}${results.passed}${ANSI.reset}`,
      );
      console.log(
        `  Failed:           ${results.failed > 0 ? ANSI.red + results.failed : ANSI.green + "0"}${ANSI.reset}`,
      );
      console.log(
        `  Total Duration:   ${(results.durationMs / 1000).toFixed(2)}s`,
      );
      console.log(
        `${ANSI.bold}------------------------------------------------------${ANSI.reset}`,
      );

      if (results.failures.length > 0) {
        console.log(
          `\n${ANSI.bold}${ANSI.red}FAILURES DETAILS (${results.failures.length}):${ANSI.reset}`,
        );
        results.failures.forEach((f, i) => {
          console.log(`\n${i + 1}) [${f.suite}] ${f.test}`);
          console.log(
            `${ANSI.red}${f.error?.stack || f.error?.message || f.error}${ANSI.reset}`,
          );
        });
      }

      if (options.json) {
        const reportPath = devOutputPath("audits", "e2e-report.json");
        const reportData = {
          timestamp: new Date().toISOString(),
          options,
          summary: {
            total: results.total,
            passed: results.passed,
            failed: results.failed,
            durationMs: results.durationMs,
          },
          failures: results.failures.map((f) => ({
            suite: f.suite,
            test: f.test,
            message: f.error?.message,
            stack: f.error?.stack,
          })),
          suites: results.suites,
        };
        fs.writeFileSync(
          reportPath,
          JSON.stringify(reportData, null, 2),
          "utf-8",
        );
        console.log(
          `\n${ANSI.cyan}📄 JSON execution report saved to: ${reportPath}${ANSI.reset}`,
        );
      }

      if (results.failed === 0 && results.total > 0) {
        console.log(
          `\n${ANSI.bgGreen}${ANSI.bold}  VERDICT: PASS  ${ANSI.reset} All ${results.total} tests executed cleanly.\n`,
        );
        exitCode = 0;
      } else {
        console.log(
          `\n${ANSI.bgRed}${ANSI.bold}  VERDICT: FAIL  ${ANSI.reset} ${results.failed} failed tests.\n`,
        );
        exitCode = 1;
      }
    }
  } finally {
    await stopLiveTestServer();
    for (const ch of openBroadcastChannels) {
      try {
        ch.close();
      } catch {
        /* ignore */
      }
    }
    openBroadcastChannels.clear();
  }
  process.exitCode = exitCode;
  // Bounded .unref()'d safety net only if a third-party handle keeps the loop alive.
  const safetyTimer = setTimeout(() => {
    const handles =
      typeof process._getActiveHandles === "function"
        ? process
            ._getActiveHandles()
            .map((h) => h?.constructor?.name || typeof h)
        : [];
    console.warn(
      `[runner] Safety exit after teardown grace window; active handles: ${JSON.stringify(handles)}`,
    );
    process.exit(exitCode);
  }, 5000);
  safetyTimer.unref?.();
}

main().catch(async (err) => {
  console.error(`${ANSI.red}FATAL ERROR IN TEST RUNNER:${ANSI.reset}`, err);
  await stopLiveTestServer().catch(() => {});
  process.exitCode = 1;
});
