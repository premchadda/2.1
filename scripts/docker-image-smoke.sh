#!/usr/bin/env bash
# Run the baked image's actual default command on local disposable services.
# No published ports, source checkout bind into app runtime, host credentials,
# Compose project or existing database. Build and security scan remain separate.
set -Eeuo pipefail
app="${1:?usage: docker-image-smoke.sh frontend|admin|backend image}"
image="${2:?usage: docker-image-smoke.sh frontend|admin|backend image}"
case "$app" in frontend|admin|backend) ;; *) exit 2;; esac
if [[ -n "${DOCKER_HOST:-}" || -n "${DOCKER_CONTEXT:-}" ]]; then
  echo "Refusing Docker environment override; use a local Docker context." >&2
  exit 2
fi
endpoint="$(docker context inspect "$(docker context show)" --format '{{.Endpoints.docker.Host}}')"
[[ "$endpoint" == unix:///* ]] || { echo "Local Unix Docker socket required." >&2; exit 2; }
root="$(cd "$(dirname "$0")/.." && pwd)"
suffix="$(openssl rand -hex 8)"
label="org.trstprep.image-smoke=$suffix"
network="trstprep-smoke-$suffix"
container="$network-$app"
db="$network-db"
redis="$network-redis"
worker="$network-worker"
containers=()
created_network=false
cleanup() {
  code=$?
  set +e
  if (( code != 0 )); then
    for c in "${containers[@]}"; do docker logs --tail 120 "$c" 2>/dev/null; done
  fi
  for c in "${containers[@]}"; do docker rm -f "$c" >/dev/null 2>&1; done
  if "$created_network"; then docker network rm "$network" >/dev/null 2>&1; fi
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM
wait_for() {
  local c="$1"; shift
  for attempt in {1..60}; do
    if "$@" >/dev/null 2>&1; then return 0; fi
    [[ "$(docker inspect "$c" --format '{{.State.Running}}')" == true ]] || return 1
    sleep 1
  done
  echo "Smoke readiness timed out for $c" >&2
  return 1
}
hardening=(--cap-drop ALL --security-opt no-new-privileges:true --read-only --tmpfs /tmp)
if [[ "$app" != backend ]]; then
  docker run -d --label "$label" --name "$container" --network none "${hardening[@]}" "$image" >/dev/null
  containers+=("$container")
  wait_for "$container" docker exec "$container" wget -q -O /dev/null http://127.0.0.1:8080/index.html
  docker exec "$container" sh -ec '
    test "$(id -u)" -ne 0
    wget -q -O /tmp/index.html http://127.0.0.1:8080/index.html
    wget -q -O /tmp/route.html http://127.0.0.1:8080/fixture/spa-route
    cmp /tmp/index.html /tmp/route.html
    asset=$(grep -oE "/assets/[^\" ]+\.js" /tmp/index.html | head -1)
    test -n "$asset"
    wget -q -O /tmp/asset.js "http://127.0.0.1:8080$asset"
    test -s /tmp/asset.js
    ! cmp -s /tmp/asset.js /tmp/index.html
    ! wget -q -O /dev/null http://127.0.0.1:8080/.env
  '
  echo "PASS: $app baked default nginx entrypoint, nonroot/read-only, SPA fallback, actual JS asset, hidden file denial."
  exit 0
fi

# Internal-only network blocks Internet egress from app/worker. Postgres is
# the same pinned PG17 Supabase image as migration CI. Redis is official,
# digest-pinned, never reuses a running broker.
pg_image=supabase/postgres:17.6.1.063@sha256:178f0976b54a39237096bfa310c1a352dbc82fb1b08dda45cdb8acb5d40c1426
redis_image=redis:7.4.2-alpine@sha256:02419de7eddf55aa5bcf49efb74e88fa8d931b4d77c07eff8a6b2144472b6952
pgpass="$(openssl rand -hex 24)"
redispass="$(openssl rand -hex 24)"
docker network create --internal --label "$label" "$network" >/dev/null
created_network=true
docker run -d --name "$db" --label "$label" --network "$network" \
  -e POSTGRES_DB=postgres -e "POSTGRES_PASSWORD=$pgpass" "$pg_image" >/dev/null
containers+=("$db")
docker run -d --name "$redis" --label "$label" --network "$network" \
  "$redis_image" redis-server --requirepass "$redispass" --save "" --appendonly no --maxmemory-policy noeviction >/dev/null
containers+=("$redis")
wait_for "$db" docker exec "$db" pg_isready -h 127.0.0.1 -U postgres -d postgres
wait_for "$redis" docker exec -e "REDISCLI_AUTH=$redispass" "$redis" redis-cli ping

# Reuse the integrity-checked schema-only bootstrap + actual migration entry
# scripts, against loopback in this private PG container namespace. The image
# supplies its own shipped application migration files and pg dependency;
# only the versioned CLI wrappers and their shared TLS helper are mounted read-only. No source tree
# is used in the runtime app/worker containers below.
docker run --rm --label "$label" --network "container:$db" \
  "${hardening[@]}" \
  -e NODE_ENV=test -e TRSTPREP_DISPOSABLE_BOOTSTRAP=1 \
  -e "DATABASE_URL=postgresql://postgres:${pgpass}@127.0.0.1:5432/postgres" \
  --mount "type=bind,src=$root/scripts/install-bootstrap-baseline.mjs,dst=/fixture/install-bootstrap-baseline.mjs,readonly" \
  --mount "type=bind,src=$root/scripts/run-migrations.mjs,dst=/fixture/run-migrations.mjs,readonly" \
  --mount "type=bind,src=$root/scripts/disposable-database.mjs,dst=/fixture/disposable-database.mjs,readonly" \
  --mount "type=bind,src=$root/scripts/lib/pg-ssl.mjs,dst=/fixture/pg-ssl.mjs,readonly" \
  --entrypoint sh "$image" -ec '
    mkdir -p /tmp/rehearsal/scripts/lib /tmp/rehearsal/apps/backend
    cp /fixture/install-bootstrap-baseline.mjs /fixture/run-migrations.mjs /fixture/disposable-database.mjs /tmp/rehearsal/scripts/
    cp /fixture/pg-ssl.mjs /tmp/rehearsal/scripts/lib/
    ln -s /app/src /tmp/rehearsal/apps/backend/src
    ln -s /app/config /tmp/rehearsal/apps/backend/config
    ln -s /app/node_modules /tmp/rehearsal/node_modules
    cd /tmp/rehearsal
    node scripts/install-bootstrap-baseline.mjs
    node scripts/run-migrations.mjs
  '

# These are isolated disposable environment values, not host secrets.
runtime_env=(
  -e NODE_ENV=production -e PORT=5001 -e RUN_MIGRATIONS_AT_BOOT=false
  -e "DATABASE_URL=postgresql://postgres:${pgpass}@$db:5432/postgres?sslmode=disable"
  -e "REDIS_URL=redis://:${redispass}@$redis:6379"
  -e "JWT_SECRET=Aa1!$(openssl rand -hex 32)"
  -e "JWT_REFRESH_SECRET=Bb2@$(openssl rand -hex 32)"
  -e "DB_ENCRYPTION_KEY=$(openssl rand -hex 32)"
  -e "SESSION_SECRET=$(openssl rand -hex 32)"
  -e "CSRF_SECRET=$(openssl rand -hex 32)"
  -e "ADMIN_API_KEY=$(openssl rand -hex 32)"
  -e FRONTEND_URL=http://127.0.0.1 -e ADMIN_PANEL_URL=http://127.0.0.1
  -e EMAIL_PROVIDER=none -e ENFORCE_HTTPS=false
)
mutable=(--tmpfs /app/uploads:uid=1001,gid=1001 --tmpfs /app/storage:uid=1001,gid=1001 --tmpfs /app/.email-spool:uid=1001,gid=1001)
docker run -d --name "$container" --label "$label" --network "$network" \
  "${hardening[@]}" "${mutable[@]}" "${runtime_env[@]}" "$image" >/dev/null
containers+=("$container")
health='fetch("http://127.0.0.1:5001/api/health").then(async r=>{const v=await r.json();process.exit(r.status===200&&v.status==="ok"?0:1)}).catch(()=>process.exit(1))'
wait_for "$container" docker exec "$container" node -e "$health"
wait_for "$container" docker exec "$container" sh -ec 'test "$(id -u)" = 1001; test -s /tmp/.backend-ready; test -w /app/storage'
docker run -d --name "$worker" --label "$label" --network "$network" \
  "${hardening[@]}" "${mutable[@]}" "${runtime_env[@]}" \
  -e IS_WORKER=true --no-healthcheck --entrypoint node "$image" src/worker/index.js >/dev/null
containers+=("$worker")
# Route a synthetic no-recipient analytics event through the real worker entry
# point. There are no users, email deliveries or production events involved.
timeout 45s docker exec "$container" node --input-type=module -e '
  import assert from "node:assert/strict";
  import { setTimeout as sleep } from "node:timers/promises";
  import { initRedis, closeRedis, isRedisReady } from "./src/infrastructure/cache/redisClient.js";
  import { initQueues, getQueue, closeQueueResources } from "./src/infrastructure/queue/queueManager.js";
  import { emitDomainEvent } from "./src/infrastructure/events/eventBus.js";
  try {
    await initRedis();
    assert.equal(isRedisReady(),true);
    assert.equal(initQueues(),true);
    const id="image-smoke-analytics";
    const receipt=await emitDomainEvent("test_started",{}, { jobId:id, replay:true });
    assert.equal(receipt.queuedJobs,1);
    const queue=getQueue("analytics");
    let result;
    for(let i=0;i<100;i++){
      const job=await queue.getJob(id);
      const state=await job?.getState();
      if(state==="failed") throw new Error("Baked worker job failed");
      if(state==="completed"){result=job.returnvalue;break;}
      await sleep(200);
    }
    assert.equal(result?.action,"analytics-test-started");
    console.log("PASS: baked worker entrypoint consumed actual Redis/BullMQ analytics event.");
  } finally { await closeQueueResources(); await closeRedis(); }
'
docker stop -t 20 "$worker" "$container" >/dev/null
[[ "$(docker inspect "$worker" --format '{{.State.ExitCode}}')" == 0 ]]
[[ "$(docker inspect "$container" --format '{{.State.ExitCode}}')" == 0 ]]
echo "PASS: baked backend default entrypoint + worker, read-only/nonroot, real migrated PG17, real Redis, health and graceful shutdown."
