/**
 * tests/e2e/harness/testServer.js
 * In-process ephemeral HTTP test server hosting the genuine Express application.
 */

import http from "node:http";
import path from "node:path";
import dns from "node:dns";
import dotenv from "dotenv";
import { ensureAuthFixtures, cleanupAuthFixtures } from "./authFixture.js";

dns.setDefaultResultOrder("ipv4first");
dotenv.config({ path: path.resolve(process.cwd(), "apps/backend/.env") });
dotenv.config();

let serverInstance = null;
let serverBaseUrl = null;
let backendAppLoaded = false;
let authFixturesAttempted = false;
let stoppingPromise = null;

function withTeardownTimeout(promise, ms, label) {
  let timer = null;
  const timeoutPromise = new Promise((resolve) => {
    timer = setTimeout(() => {
      console.warn(
        `[testServer] Teardown step timed out after ${ms}ms: ${label}`,
      );
      resolve();
    }, ms);
    timer.unref?.();
  });
  return Promise.race([
    Promise.resolve(promise)
      .catch((err) => {
        console.warn(
          `[testServer] Teardown warning (${label}): ${err?.message || err}`,
        );
      })
      .finally(() => {
        if (timer) clearTimeout(timer);
      }),
    timeoutPromise,
  ]);
}

async function closeHttpServer() {
  const srv = serverInstance;
  serverInstance = null;
  serverBaseUrl = null;
  if (!srv) return;

  try {
    srv.closeIdleConnections?.();
  } catch {
    /* ignore */
  }
  const closePromise = new Promise((resolve) => {
    try {
      srv.close(() => resolve());
    } catch {
      resolve();
    }
  });
  try {
    srv.closeAllConnections?.();
  } catch {
    /* ignore */
  }
  await withTeardownTimeout(closePromise, 3000, "httpServer.close");
}

async function stopBackendHandles() {
  // 1. Stop timers/schedulers/cleaners if backend modules were loaded.
  if (backendAppLoaded) {
    const safeImport = (specifier) => import(specifier).catch(() => null);
    const [csrfMod, attemptMod, schedMod, outboxMod, purgeMod] =
      await Promise.all([
        safeImport("../../../apps/backend/src/middleware/csrf.middleware.js"),
        safeImport(
          "../../../apps/backend/src/modules/attempts/attempt.routes.js",
        ),
        safeImport("../../../apps/backend/src/services/core/testScheduler.js"),
        safeImport(
          "../../../apps/backend/src/infrastructure/queue/outboxPoller.js",
        ),
        safeImport("../../../apps/backend/src/workers/accountPurgeWorker.js"),
      ]);

    try {
      if (csrfMod?.csrfCleanupInterval) {
        clearInterval(csrfMod.csrfCleanupInterval);
      }
    } catch {
      /* ignore */
    }
    try {
      attemptMod?.stopAttemptSweep?.();
    } catch {
      /* ignore */
    }
    try {
      schedMod?.stopScheduler?.();
    } catch {
      /* ignore */
    }
    try {
      outboxMod?.stopOutboxPoller?.();
      outboxMod?.stopAttemptCleaner?.();
    } catch {
      /* ignore */
    }
    try {
      purgeMod?.stopAccountPurgeCron?.();
    } catch {
      /* ignore */
    }

    // 2. Close queues, WebSocket, messageBroker, and Redis.
    const [queueMod, wsMod, brokerMod, redisMod] = await Promise.all([
      safeImport(
        "../../../apps/backend/src/infrastructure/queue/queueManager.js",
      ),
      safeImport(
        "../../../apps/backend/src/infrastructure/websocket/websocketManager.js",
      ),
      safeImport(
        "../../../apps/backend/src/infrastructure/events/messageBroker.js",
      ),
      safeImport(
        "../../../apps/backend/src/infrastructure/cache/redisClient.js",
      ),
    ]);

    if (queueMod?.closeQueueResources) {
      await withTeardownTimeout(
        queueMod.closeQueueResources(),
        3000,
        "closeQueueResources",
      );
    }
    if (wsMod?.closeWebSocket) {
      await withTeardownTimeout(wsMod.closeWebSocket(), 3000, "closeWebSocket");
    }
    const broker = brokerMod?.messageBroker || brokerMod?.default;
    if (broker) {
      await withTeardownTimeout(
        (async () => {
          try {
            await broker.unsubscribeAll?.();
          } catch {
            /* ignore */
          }
          await broker.close?.();
        })(),
        3000,
        "messageBroker.close",
      );
    }
    if (redisMod?.closeRedis) {
      await withTeardownTimeout(redisMod.closeRedis(), 3000, "closeRedis");
    }
  }

  // 3. Close DB pools (including servicePool if separate from writePool/readPool).
  if (backendAppLoaded || authFixturesAttempted) {
    const [dbMod, repMod] = await Promise.all([
      import("../../../apps/backend/src/infrastructure/database/postgres-helpers.js").catch(
        () => null,
      ),
      import("../../../apps/backend/config/database-replicas.js").catch(
        () => null,
      ),
    ]);

    if (dbMod?.dbHelpers?.close) {
      await withTeardownTimeout(
        dbMod.dbHelpers.close(),
        3000,
        "dbHelpers.close",
      );
    }

    if (repMod) {
      const extraPools = new Set(
        [
          repMod.getWritePool?.(),
          repMod.getReadPool?.(),
          repMod.getServicePool?.(),
        ].filter(Boolean),
      );
      for (const p of extraPools) {
        if (typeof p.end !== "function" || p.ending || p.ended) continue;
        await withTeardownTimeout(
          p.end().catch((err) => {
            if (!err?.message?.includes("Called end on pool more than once")) {
              throw err;
            }
          }),
          3000,
          "pool.end",
        );
      }
    }
  }
}

export async function ensureLiveTestServer() {
  if (serverBaseUrl) {
    return serverBaseUrl;
  }

  // 1. If an external server is already configured and reachable, use it
  const configuredUrl = process.env.API_BASE_URL || "http://127.0.0.1:5001";
  try {
    const probe = await fetch(`${configuredUrl}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    if (probe.status < 500) {
      authFixturesAttempted = true;
      await ensureAuthFixtures();
      serverBaseUrl = configuredUrl;
      return serverBaseUrl;
    }
  } catch {
    // External server not running; proceed to start in-process server
  }

  // 2. Start in-process Express server on ephemeral port (port 0)
  const { default: app } =
    await import("../../../apps/backend/src/app-port5001.js");
  backendAppLoaded = true;
  authFixturesAttempted = true;
  await ensureAuthFixtures();
  serverInstance = http.createServer(app);
  await new Promise((resolve, reject) => {
    serverInstance.listen(0, "127.0.0.1", () => resolve());
    serverInstance.on("error", reject);
  });

  const { port } = serverInstance.address();
  serverBaseUrl = `http://127.0.0.1:${port}`;
  return serverBaseUrl;
}

export async function stopLiveTestServer() {
  if (stoppingPromise) return stoppingPromise;
  stoppingPromise = (async () => {
    try {
      // Stop accepting new requests and drop keep-alive sockets first.
      await closeHttpServer();
      // Remove ephemeral auth fixtures while DB/Redis handles are still open.
      if (authFixturesAttempted) {
        await withTeardownTimeout(
          cleanupAuthFixtures(),
          10000,
          "cleanupAuthFixtures",
        );
      }
    } finally {
      await stopBackendHandles();
      backendAppLoaded = false;
      authFixturesAttempted = false;
    }
  })();
  try {
    await stoppingPromise;
  } finally {
    stoppingPromise = null;
  }
}
