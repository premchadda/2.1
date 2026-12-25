#!/usr/bin/env node
// Real Redis/BullMQ + real Nodemailer SMTP wire integration. Only synthetic
// jobs and an in-process, loopback-only SMTP sink. Never use existing Redis,
// SMTP, database, .env files, or service credentials.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import Redis from "ioredis";

const dir = await mkdtemp(join(tmpdir(), "trstprep-broker-"));
const originalCwd = process.cwd();
const password = randomBytes(24).toString("hex");
const recipient = "synthetic@example.invalid";
const sender = "sender@example.invalid";
let redisProcess;
let redis;
let appRedis;
let queues;
let broker;
let peer;
let smtp;
const sockets = new Set();
const deliveries = [];
let dataAttempts = 0;
const deadline = async (label, check, ms = 12_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const result = await check();
    if (result) return result;
    await sleep(100);
  }
  throw new Error(`Timed out: ${label}`);
};
const listen = (server) =>
  new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server.address().port));
  });
const stopServer = (server) =>
  new Promise((resolve) => server.close(resolve));

try {
  // Even if a failed worker attempts DLQ logging, there is no reachable DB.
  // Change cwd before importing app modules so dotenv cannot load repo .env.
  process.chdir(dir);
  for (const name of Object.keys(process.env)) {
    if (/^(DATABASE_|PG_|REDIS_|SMTP_|EMAIL_|AWS_|SENDGRID_|SENTRY_)/.test(name)) {
      delete process.env[name];
    }
  }
  delete process.env.INSTANCE_ID;
  Object.assign(process.env, {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://no-db@127.0.0.1:1/never",
    PG_CONNECTION_TIMEOUT_MS: "500",
    EMAIL_PROVIDER: "smtp",
    SMTP_HOST: "127.0.0.1",
    SMTP_SECURE: "false",
    SMTP_USER: "synthetic",
    SMTP_PASSWORD: password,
    FROM_EMAIL: sender,
    FRONTEND_URL: "http://127.0.0.1",
    QUEUE_JOB_ATTEMPTS: "2",
    QUEUE_JOB_BACKOFF_DELAY: "200",
    REDIS_COMMAND_TIMEOUT_MS: "1500",
    REDIS_MAX_RETRIES_PER_REQUEST: "1",
  });

  // Reserve only a loopback port; random Redis password prevents accidentally
  // joining another listener during the brief bind race.
  const reserve = createServer();
  const redisPort = await listen(reserve);
  await stopServer(reserve);
  process.env.REDIS_URL = `redis://:${password}@127.0.0.1:${redisPort}`;
  redisProcess = spawn(process.env.CI_REDIS_SERVER || "redis-server", [
    "--bind", "127.0.0.1", "--port", String(redisPort), "--protected-mode", "yes",
    "--requirepass", password, "--save", "", "--appendonly", "no",
    "--maxmemory-policy", "noeviction", "--dir", dir,
  ], { cwd: dir, stdio: ["ignore", "ignore", "pipe"] });
  let spawnError;
  redisProcess.once("error", (err) => { spawnError = err; });
  redis = new Redis(process.env.REDIS_URL, {
    lazyConnect: true, retryStrategy: () => null, connectTimeout: 300,
    maxRetriesPerRequest: 0, enableOfflineQueue: false,
  });
  redis.on("error", () => {});
  await deadline("private Redis ready", async () => {
    if (spawnError) throw spawnError;
    if (redisProcess.exitCode !== null) throw new Error("Redis exited before readiness");
    try {
      await redis.connect();
      return await redis.ping() === "PONG";
    } catch {
      redis.disconnect();
      return false;
    }
  });
  assert.equal(await redis.dbsize(), 0, "Redis must be fresh");

  smtp = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    let buffer = "";
    let data = null;
    let envelope;
    const send = (line) => socket.write(`${line}\r\n`);
    send("220 synthetic.test ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        if (data !== null) {
          if (line !== ".") { data.push(line); continue; }
          dataAttempts++;
          if (dataAttempts === 1) {
            // Force a real provider failure, then verify BullMQ retries.
            send("451 4.3.0 Synthetic temporary rejection");
          } else {
            deliveries.push({ ...envelope, raw: data.join("\r\n") });
            send("250 2.0.0 Synthetic accepted");
          }
          data = null;
        } else if (/^(EHLO|HELO) /i.test(line)) {
          send("250-synthetic.test");
          send("250 AUTH PLAIN");
        } else if (/^AUTH PLAIN /i.test(line)) {
          const expected = `\0synthetic\0${password}`;
          send(Buffer.from(line.slice(11), "base64").toString() === expected
            ? "235 2.7.0 Synthetic authenticated" : "535 Invalid synthetic credentials");
        } else if (/^MAIL FROM:/i.test(line)) {
          envelope = { from: line, to: [] };
          send("250 OK");
        } else if (/^RCPT TO:/i.test(line)) {
          // A fixture must be incapable of sending to any other destination.
          if (line.toLowerCase().includes(`<${recipient}>`)) {
            envelope.to.push(line); send("250 OK");
          } else send("550 Fixture recipient only");
        } else if (line === "DATA") {
          data = []; send("354 End data with <CRLF>.<CRLF>");
        } else if (line === "QUIT") {
          send("221 Bye"); socket.end();
        } else if (line === "RSET" || line === "NOOP") send("250 OK");
        else send("500 Unexpected command");
      }
    });
  });
  process.env.SMTP_PORT = String(await listen(smtp));

  appRedis = await import("../src/infrastructure/cache/redisClient.js");
  queues = await import("../src/infrastructure/queue/queueManager.js");
  const { emitDomainEvent } = await import("../src/infrastructure/events/eventBus.js");
  ({ messageBroker: broker } = await import("../src/infrastructure/events/messageBroker.js"));
  // Distinct broker identity + a real independent Redis subscriber connection.
  ({ messageBroker: peer } = await import(`../src/infrastructure/events/messageBroker.js?peer=${password}`));
  const { default: emailService } = await import("../src/services/EmailService.js");
  await appRedis.initRedis();
  assert.equal(appRedis.isRedisReady(), true);
  assert.equal(queues.initQueues(), true);
  await broker.init();
  await peer.init();
  assert.equal(broker.initialized, true);
  assert.equal(peer.initialized, true);
  const local = [];
  const remote = [];
  broker.subscribe("smoke:synthetic", (payload, options) => local.push({ payload, options }));
  peer.subscribe("smoke:synthetic", (payload, options) => remote.push({ payload, options }));
  await broker.publish("smoke:synthetic", { id: "fixture" });
  await deadline("cross-broker Redis event", () => remote.length === 1);
  await sleep(200);
  assert.equal(local.length, 1, "publisher does not double-deliver on loopback");
  assert.equal(remote.length, 1);
  assert.equal(remote[0].options.isExternalSource, true);
  assert.deepEqual(remote[0].payload, { id: "fixture" });

  // Real queue routing, real worker, real notification provider. The fixture
  // handler deliberately has no persistent user database; recipient/claim SQL
  // is covered by the separate outbox/migration rehearsal.
  const handled = [];
  const workerMap = queues.startWorkers({
    notifications: async (job) => {
      handled.push({ id: job.id, name: job.name, payload: job.data.payload, attempt: job.attemptsMade });
      if (job.name === "notifications.scheduled-reminder-email") {
        assert.deepEqual(job.data.payload, { userId: 42, notificationUuid: "00000000-0000-4000-8000-000000000042" });
        const result = await emailService.sendNotificationEmail(
          recipient, "Synthetic reminder", "Synthetic body", null, { direct: true },
        );
        if (!result.success) throw new Error("Synthetic SMTP delivery rejected");
        return { success: true };
      }
      throw new Error("Unexpected fixture job");
    },
  }, { notifications: 1 });
  const worker = workerMap.get("notifications");
  await worker.waitUntilReady();
  const workerErrors = [];
  worker.on("error", (err) => workerErrors.push(err.message));
  // Wait longer than the cache command timeout to exercise idle blocking.
  await sleep(1800);
  const payload = { userId: 42, notificationUuid: "00000000-0000-4000-8000-000000000042" };
  const options = { replay: true, jobId: "outbox-smoke-42" };
  const receipt = await emitDomainEvent("scheduled_reminder_email", payload, options);
  assert.equal(receipt.queuedJobs, 1);
  const duplicate = await emitDomainEvent("scheduled_reminder_email", payload, options);
  assert.equal(duplicate.queuedJobs, 1);
  const queue = queues.getQueue("notifications");
  const completed = await deadline("notification worker retries then completes", async () => {
    const job = await queue.getJob(options.jobId);
    // getState can observe completion after the first getJob snapshot. Take
    // a fresh snapshot for attemptsMade rather than asserting stale job data.
    return (await job?.getState()) === "completed"
      ? queue.getJob(options.jobId)
      : null;
  });
  assert.equal(completed.attemptsMade, 2);
  assert.equal(handled.length, 2, "same outbox ID deduplicated");
  assert.deepEqual(handled.map((job) => job.attempt), [0, 1]);
  assert.equal(dataAttempts, 2);
  assert.equal(deliveries.length, 1);
  assert.match(deliveries[0].from, /<sender@example\.invalid>/i);
  assert.equal(deliveries[0].to.length, 1);
  assert.match(deliveries[0].to[0], /<synthetic@example\.invalid>/i);
  assert.match(deliveries[0].raw, /Subject: Trstprep - Synthetic reminder/i);
  assert.equal(workerErrors.length, 0, workerErrors.join("; "));

  // Repeat configuration uses the actual BullMQ scheduler and deduplicates
  // registration across API restarts without waiting six real hours.
  const repeatOptions = { repeat: { every: 21600000 }, jobId: "scheduled-reminders-6h" };
  await queues.addJob("notifications", "notifications.scheduled-reminders", { payload: { inactivityHours: 24 } }, repeatOptions);
  await queues.addJob("notifications", "notifications.scheduled-reminders", { payload: { inactivityHours: 24 } }, repeatOptions);
  assert.equal((await queue.getRepeatableJobs()).length, 1);
  await queues.closeQueueResources();
  // Only the main Redis connection, two independent broker subscriptions,
  // and this fixture's probe may remain. Worker/producer clients must close.
  await deadline("owned BullMQ connections closed", async () => {
    const info = await redis.info("clients");
    return Number(info.match(/connected_clients:(\d+)/)[1]) === 4;
  });
  console.log("PASS: real Redis pub/sub, BullMQ idle/start/replay/retry/repeat/close, and actual SMTP wire delivery (2 DATA attempts; 1 synthetic acceptance).");
} finally {
  try { await queues?.closeQueueResources(); } catch {}
  try { await broker?.close(); } catch {}
  try { await peer?.close(); } catch {}
  try { await appRedis?.closeRedis(); } catch {}
  redis?.disconnect();
  for (const socket of sockets) socket.destroy();
  if (smtp) await stopServer(smtp);
  if (redisProcess && redisProcess.exitCode === null && redisProcess.pid) {
    redisProcess.kill("SIGTERM");
    await Promise.race([new Promise((resolve) => redisProcess.once("exit", resolve)), sleep(3000)]);
    if (redisProcess.exitCode === null) redisProcess.kill("SIGKILL");
  }
  process.chdir(originalCwd);
  await rm(dir, { recursive: true, force: true });
}
