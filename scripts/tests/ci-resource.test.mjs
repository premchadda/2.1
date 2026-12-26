import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const read = (name) =>
  readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const ci = read('ci');
const warm = read('keep-warm');
const job = (name) => ci.split(`\n  ${name}:\n`)[1]?.split(/\n  [a-z0-9-]+:\n/)[0] ?? '';

test('Build All requires every CI check and does not treat skipped results as success', () => {
  const gate = job('verification-gate');
  assert.match(gate, /if: \$\{\{ always\(\) \}\}/);
  const required = gate.match(/needs: \[([^\]]+)\]/)[1].split(/,\s*/).sort();
  const all = [...ci.split('\njobs:\n')[1].matchAll(/^  ([a-z0-9-]+):$/gm)]
    .map((m) => m[1]).filter((name) => name !== 'verification-gate').sort();
  assert.deepEqual(required, all);
  assert.match(gate, /all\(\.\[\]; \.result == "success"\)/);
  for (const name of ['lint', 'test', 'tear-pbt', 'tear-mbt', 'build', 'docker-scan', 'test-migrations', 'repository-checks', 'sast-codeql', 'sast-semgrep', 'data-guard', 'k6-smoke']) assert.ok(job(name), name);
  assert.match(job('k6-smoke'), /K6_CI_HEALTH_ONLY=1/);
});

test('scoped frozen installs include root plus app dependencies; full builds and lint stay full', () => {
  for (const name of ['test', 'tear-pbt', 'tear-mbt', 'test-migrations', 'k6-smoke']) {
    assert.match(job(name), /pnpm --filter trstprep-monorepo --filter .*\.\.\..* install --frozen-lockfile/);
  }
  for (const name of ['lint', 'build']) assert.match(job(name), /pnpm install --frozen-lockfile/);
  assert.match(read('security'), /pnpm audit --prod --audit-level=moderate/);
  assert.match(read('security'), /pnpm run lint/);
  assert.match(read('security'), /trivy fs/);
});

test('third-party workflow actions and images are content pinned, without skipping security/image scans', () => {
  for (const name of ['ci', 'data-guard', 'no-env', 'security']) {
    for (const [, ref] of read(name).matchAll(/^\s*-?\s*uses:\s+([^\s#]+)/gm)) {
      if (ref.startsWith('./')) continue;
      assert.match(ref, /@[a-f0-9]{40}$/);
    }
  }
  assert.match(job('sast-semgrep'), /semgrep\/semgrep:1\.102\.0@sha256:[a-f0-9]{64}/);
  for (const name of ['test-migrations', 'k6-smoke']) assert.match(job(name), /image: [^\s]+@sha256:[a-f0-9]{64}/);
  assert.match(job('k6-smoke'), /grafana\/k6:[^\s]+@sha256:[a-f0-9]{64}/);
});

test('manual browser fixture does not silently alter automatic PR gate', () => {
  assert.match(ci, /browser_fixture:\s+description:[^\n]+\n\s+type: boolean\n\s+default: false/);
  assert.match(job('test'), /github.event_name == 'workflow_dispatch' && inputs.browser_fixture/);
  assert.match(job('test'), /playwright==1\.62\.0/);
  assert.match(job('test'), /tests\/browser\/question_surfaces_playwright\.py/);
  assert.match(job('test'), /tests\/browser\/dialog_accessibility_playwright\.py/);
});

test('keep-warm cron covers each UTC hour exactly once; peak uses 60 runner jobs/day', () => {
  const schedules = [...warm.matchAll(/cron: '(3-53\/10) ([^']+) \* \* \*'/g)];
  assert.equal(schedules.length, 2);
  const hours = (expr) => expr.split(',').flatMap((range) => {
    const [start, end = start] = range.split('-').map(Number);
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  });
  const peak = hours(schedules[0][2]);
  const off = hours(schedules[1][2]);
  assert.equal(peak.length * 6, 60);
  assert.deepEqual([...peak, ...off].sort((a, b) => a - b), Array.from({ length: 24 }, (_, i) => i));
  assert.match(warm, /github.event_name != 'schedule'/);
  assert.match(warm, /vars.TRSTPREP_KEEP_WARM_MODE != 'off'/);
  assert.match(warm, /vars.TRSTPREP_KEEP_WARM_MODE != 'peak'/);
  assert.match(warm, /github.event.schedule == '3-53\/10 1-5,12-16 \* \* \*'/);
});
