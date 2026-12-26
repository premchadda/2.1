#!/usr/bin/env bash
# Local-only measured actual learner rollups. No services or real account data.
set -euo pipefail
if [ "$#" != 1 ]; then
  printf 'Usage: %s <output-json-path>\n' "$0" >&2
  exit 2
fi
output=$(realpath -m "$1")
root=$(cd "$(dirname "$0")/../.." && pwd)
app="$root/apps/frontend"
mkdir -p "$(dirname "$output")"
temp=$(mktemp --suffix=.test.js "$app/src/__tests__/__rollup_bench.XXXXXX")
trap 'rm -f "$temp"' EXIT
cp "$root/scripts/benchmark/learner-rollup-bench.vitest.js" "$temp"
cd "$app"
LEARNER_ROLLUP_OUT="$output" ./node_modules/.bin/vitest run "src/__tests__/$(basename "$temp")" --maxWorkers=1
