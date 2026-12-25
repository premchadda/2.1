#!/usr/bin/env bash
# Adapter for the broker/SMTP rehearsal. The fixture supplies a random port,
# unique password, cwd and loopback-only bind. The image digest matches the
# published official Redis 7.4.2 Alpine manifest.
set -euo pipefail
exec docker run --rm --network host --read-only \
  --user "$(id -u):$(id -g)" \
  --tmpfs /tmp --volume "$PWD:$PWD:rw" \
  redis:7.4.2-alpine@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952 \
  redis-server "$@"
