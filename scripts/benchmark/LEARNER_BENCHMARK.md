# Reproduce learner UI profiling locally

These are synthetic fixture benchmarks of production bundles, not live traffic or field Core Web Vitals. They serve the supplied distribution on loopback only and provide mock JSON endpoints. No database or service credentials or production access are required. Chromium DNS is constrained to loopback. Use an authorized local Chromium executable and Python Playwright. Keep result JSON outside tracked source (e.g. the ignored Dev Files directory).

## Build and perform the 35-route matrix

From the checkout root, build a learner release using the local fixture origin:

```sh
cd apps/frontend
VITE_API_URL=http://127.0.0.1:4178 VITE_BACKEND_URL=http://127.0.0.1:4178 VITE_SITE_URL=https://fixture.invalid pnpm run build
cd ../..
python scripts/benchmark/learner-route-bench.py \
  --dist apps/frontend/dist --chromium /path/to/chromium \
  --output 'Dev Files/learner-routes.json' \
  --devices desktop,mobile --samples 3 --hero --pwa
```

Each sample uses a fresh browser context for cold and normal same-context navigation for warm; HTTP asset caching is available. Service workers are separately tested with their own context so route measurements do not hide cache effects. API fixtures have a deterministic 35ms server delay by default. Render/paint/LCP proxy, CLS, long-task durations, resource transfer sizes, API waterfall timings, DOM node counts and route/error observations are collected as raw samples. The heading/readiness heuristic is not a substitute for asserting the business behavior of individual pages. For quick profiling use `--routes Home,TestResult,TestInterface`, `--devices desktop` and `--samples 1`; never interpret p95 from one observation. Run without other CPU-heavy workloads for better comparative timing. Logged fixture/fallback/errors must be interpreted separately from successfully rendered route samples. `--hero` records three one-second visible, offscreen and resumed canvas/frame intervals on desktop/mobile and with normal/reduced motion. `--pwa` measures the real generated service-worker cache and offline fallback navigation. The synthetic host is not intended for remote access.

Run the same commands on before and after checkouts with identical fixture parameters and compare the raw JSON; don't compare dev against production. The fixture server serves gzip assets (deterministic level 6) and cache headers; it does not emulate real device/network conditions. Browser-based transfer and timing results are local laboratory observations, not real-world INP or LCP.

## Exercise actual IndexedDB and WebCrypto

In an isolated disposable checkout, create a temporary HTML entry in `apps/frontend/__vault_bench.html`:

```html
<!doctype html><html><body>Vault fixture<script type="module">
import * as vault from "/src/shared/lib/offline/IndexedDBAttemptVault.js";
window.__vaultModule = vault;
</script></body></html>
```

Run `VITE_API_URL=http://127.0.0.1:4179 pnpm exec vite --host 127.0.0.1 --port 4179 --strictPort` from `apps/frontend`. Then in the same computer/session (the browser must be able to reach the local server):

```sh
python scripts/benchmark/learner-vault-bench.py \
  --chromium /path/to/chromium --output 'Dev Files/learner-vault.json'
```

The harness imports the real vault module, writes synthetic answer batches (100/500), checks ciphertext and non-extractable keys, indexed pending queue, persisted reload state and per-attempt clear isolation. Data is only in a fresh browser context and removed on context shutdown. Shut down Vite and delete the temporary HTML file after the run.

## Measure recorded result rollups without changing historical grading

Run the actual exported path/subject functions against deterministic synthetic wide and ordinary 100/1,000/3,000-question fixtures (12 samples per case). The benchmark records raw measurements, p50/p95, row counts and SHA-256 hashes of complete result rows including recorded score/time and missing-field markers, and checks deterministic output and unchanged attempt identity. It writes a temporary test entry and removes it afterward.

    scripts/benchmark/run-learner-rollup-bench.sh 'Dev Files/learner-rollup.json'

Run this same script in a baseline checkout and modified checkout (copy just the harness files into a disposable baseline checkout if not present there) and compare complete output hashes case-by-case. Synthetic wide 3,000-question fixtures can take several seconds per sample on older implementations; the runner's longer timeout is only for this benchmark. Do not run concurrent builds or tests if comparing absolute timings.

For the additional actual assessment keyboard/countdown check run learner-route-bench.py with --routes none --exam-flow. For the detailed synthetic video/series and entitled leaderboard surfaces run with --routes VideoDetail,Videos,TestDetails,Leaderboard --deep-fixtures (synthetic local Pro entitlement only).
