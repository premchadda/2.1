import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file) =>
  readFileSync(new URL(`../../${file}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const compose = read("docker-compose.yml");
const dev = read("docker-compose.dev.yml");
const prod = read("docker-compose.prod.yml");
const edge = read("deploy/nginx/nginx.conf");

function service(config, name) {
  const start = config.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `missing Compose service ${name}`);
  const tail = config.slice(start + name.length + 5);
  // The next two-space service or top-level configuration starts a new block.
  const next = tail.search(/^ {0,2}[\w-]+:\s*$/m);
  return next < 0 ? tail : tail.slice(0, next);
}

for (const [app, hostPort] of [
  ["frontend", 3000],
  ["admin-panel", 3002],
]) {
  test(`${app} uses unprivileged read-only nginx and stable host port`, () => {
    const dockerfile = read(`apps/${app}/Dockerfile`);
    const nginx = read(`apps/${app}/nginx.conf`);
    const config = service(compose, app);
    assert.match(dockerfile, /USER nginx\s+EXPOSE 8080/);
    assert.match(dockerfile, /ENTRYPOINT \[\]/);
    assert.match(dockerfile, /127\.0\.0\.1:8080\/index\.html/);
    assert.match(dockerfile, /nginx\.conf \/etc\/nginx\/nginx\.conf/);
    assert.match(nginx, /listen 8080;/);
    assert.match(nginx, /pid \/tmp\/nginx\.pid;/);
    for (const path of ["client_body", "proxy", "fastcgi", "uwsgi", "scgi"]) {
      assert.match(nginx, new RegExp(`${path}_temp_path /tmp/`));
    }
    assert.match(nginx, /resolver 127\.0\.0\.11/);
    assert.match(nginx, /server backend-1:5001 resolve;/);
    assert.match(nginx, /server backend-2:5001 resolve;/);
    assert.doesNotMatch(nginx, /proxy_pass http:\/\/backend:5001/);
    assert.match(
      nginx,
      /location = \/index\.html \{ expires -1; try_files \$uri =404; \}/,
    );
    assert.match(config, new RegExp(`127\\.0\\.0\\.1:${hostPort}:8080`));
    assert.match(config, /cap_drop:\s+- ALL/);
    assert.match(config, /read_only: true/);
    assert.match(config, /tmpfs:\s+- \/tmp/);
    assert.doesNotMatch(config, /\/var\/(cache\/nginx|run|log\/nginx)/);
    assert.doesNotMatch(config, /- backend-net/);
    assert.match(service(dev, app), /--port 8080 --strictPort/);
    assert.match(service(prod, app), /ports: !reset \[\]/);
    assert.match(edge, new RegExp(`http://${app}:8080`));
    assert.doesNotMatch(edge, new RegExp(`http://${app}:80;`));
  });
}

test("official app base image references are pinned, not rolling upgrades", () => {
  for (const app of ["frontend", "admin-panel", "backend"]) {
    const dockerfile = read(`apps/${app}/Dockerfile`);
    for (const from of dockerfile.matchAll(/^FROM (\S+)/gm)) {
      assert.match(from[1], /@sha256:[a-f0-9]{64}$/);
    }
    assert.doesNotMatch(dockerfile, /apk upgrade/);
    if (app === "backend") {
      for (const pkg of ["busybox", "busybox-binsh", "ssl_client"]) {
        assert.ok(dockerfile.includes(`${pkg}>=1.38.0-r12`));
      }
    } else {
      for (const pkg of ["busybox", "busybox-binsh", "ssl_client"]) {
        assert.ok(dockerfile.includes(`${pkg}>=1.37.0-r35`));
      }
      for (const pkg of ["libcrypto3", "libssl3"]) {
        assert.ok(dockerfile.includes(`${pkg}>=3.5.10-r0`));
      }
    }
  }
  assert.match(
    service(compose, "nginx"),
    /image: nginx:[^\s]+@sha256:[a-f0-9]{64}/,
  );
});

test("API readiness, storage mounts and reverse proxy contracts are consistent", async () => {
  const dockerfile = read("apps/backend/Dockerfile");
  const health = JSON.parse(
    dockerfile.match(/HEALTHCHECK[^\n]*\\\s*\n\s*CMD (\[[^\n]*\])/)[1],
  );
  for (const name of ["backend-1", "backend-2"]) {
    const config = service(compose, name);
    const composeHealth = JSON.parse(config.match(/test: (\[[^\n]*\])/)[1]);
    assert.deepEqual(composeHealth, ["CMD", ...health]);
    assert.match(config, /CANONICAL_API_ORIGIN=/);
    assert.match(config, /backend-storage:\/app\/storage/);
    assert.match(config, /frontend-net/);
    assert.match(config, /read_only: true/);
    assert.match(service(prod, name), /ports: !reset \[\]/);
  }
  assert.match(service(compose, "worker"), /healthcheck:\s+disable: true/);
  assert.match(
    service(compose, "worker"),
    /backend-spool:\/app\/\.email-spool/,
  );
  assert.match(dockerfile, /USER appuser/);
  assert.doesNotMatch(dockerfile, /COPY.*--chown=appuser/);
  assert.match(dockerfile, /require\('bcrypt'\); require\('sharp'\)/);
  let status = 200;
  let seenProto;
  let hits = 0;
  const server = createServer((req, res) => {
    seenProto = req.headers["x-forwarded-proto"];
    hits++;
    res.statusCode = status;
    if (status === 308) res.setHeader("Location", "/api/health");
    res.end("health");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const probe = () =>
      new Promise((resolve, reject) => {
        const child = spawn(health[0], health.slice(1), {
          env: { ...process.env, PORT: String(server.address().port) },
          stdio: "ignore",
        });
        child.once("error", reject);
        child.once("exit", resolve);
      });
    assert.equal(await probe(), 0);
    assert.equal(seenProto, "https");
    status = 308;
    assert.equal(await probe(), 1);
    status = 503;
    assert.equal(await probe(), 1);
    assert.equal(hits, 3, "health probe must not follow a redirect");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
