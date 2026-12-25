import fs from "fs/promises";
import path from "path";
import { createHash } from "node:crypto";

import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, "..", "..", "..");
const STORAGE_DIR = path.join(BACKEND_ROOT, "storage", "tests");
// These objects are addressed by their exact bytes, never by a mutable draft
// path. Local storage stays on the existing storage volume, and the
// /storage/tests route rejects all direct reads of answer-key files.
const PRIVATE_DIR = path.join(STORAGE_DIR, "versions");
const VERSIONED_PATH =
  /^private-test-content\/([1-9]\d*)\/([a-f0-9]{64})\.json$/;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_ENTRIES = 16;
const MAX_WARM_READS = 4;
const verifiedContent = new Map();
const pendingContent = new Map();
let cacheBytes = 0;

const digestOf = (body) =>
  createHash("sha256").update(body, "utf8").digest("hex");
const versionedPath = (id, digest) =>
  `private-test-content/${id}/${digest}.json`;
const storageScope = () =>
  useSupabase()
    ? `supabase:${process.env.SUPABASE_URL}`
    : isS3Mode()
      ? `s3:${process.env.S3_ENDPOINT || ""}:${process.env.S3_BUCKET}`
      : "local";

function verifyVersionedContent(raw, id, digest) {
  if (typeof raw !== "string" || digestOf(raw) !== digest) {
    throw new Error("Stored test content checksum mismatch");
  }
  const data = JSON.parse(raw);
  if (String(data.testId) !== String(id) || !Array.isArray(data.sections)) {
    throw new Error("Stored test identity or sections are invalid");
  }
  return data;
}

function rememberVerified(key, raw, etag = null) {
  const bytes = Buffer.byteLength(raw, "utf8");
  forgetVerified(key);
  if (bytes > MAX_CACHE_BYTES) return;
  while (
    verifiedContent.size >= MAX_CACHE_ENTRIES ||
    cacheBytes + bytes > MAX_CACHE_BYTES
  ) {
    const oldest = verifiedContent.keys().next().value;
    cacheBytes -= verifiedContent.get(oldest).bytes;
    verifiedContent.delete(oldest);
  }
  verifiedContent.set(key, { raw, bytes, etag });
  cacheBytes += bytes;
}

// Bound the full provider transfer, including streaming body consumption;
// an SDK send deadline alone may resolve as soon as response headers arrive.
async function readS3Body(client, command) {
  const signal = AbortSignal.timeout(15000);
  const response = await client.send(command, { abortSignal: signal });
  const body = response.Body;
  if (signal.aborted) {
    body?.destroy?.();
    throw signal.reason;
  }
  let onAbort;
  const deadline = new Promise((_, reject) => {
    onAbort = () => {
      body?.destroy?.();
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    return await Promise.race([body.transformToString("utf8"), deadline]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

async function readVersionedRaw(id, digest) {
  if (useSupabase()) {
    // No fallback to an unversioned object: the digest is part of the pin.
    const response = await privateObject(
      "GET",
      `authenticated/test-content/versions/${id}/${digest}.json`,
      undefined,
      false,
      { raw: true },
    );
    return response.raw;
  }
  if (isS3Mode()) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    return readS3Body(
      client,
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: `tests/versions/${id}/${digest}.json`,
      }),
    );
  }
  return fs.readFile(path.join(PRIVATE_DIR, id, `${digest}.json`), "utf8");
}

async function readVersionedContent(
  contentPath,
  match,
  { warming = false } = {},
) {
  const [, id, digest] = match;
  const key = `${storageScope()}:${contentPath}`;
  const entry = verifiedContent.get(key);
  if (entry) {
    // Only bytes whose exact content was verified can enter this cache.
    verifiedContent.delete(key);
    verifiedContent.set(key, entry);
    return JSON.parse(entry.raw);
  }
  let pending = pendingContent.get(key);
  if (!pending) {
    // Instruction-page warming may not starve actual assessment requests.
    if (warming && pendingContent.size >= MAX_WARM_READS) return null;
    pending = (async () => {
      const raw = await readVersionedRaw(id, digest);
      verifyVersionedContent(raw, id, digest);
      rememberVerified(key, raw);
      return raw;
    })();
    pendingContent.set(key, pending);
    void pending
      .finally(() => {
        if (pendingContent.get(key) === pending) pendingContent.delete(key);
      })
      .catch(() => {});
  }
  // Fresh parse per caller: question preparation is free to mutate its copy.
  return JSON.parse(await pending);
}

function warmTestContent(contentPath, testId) {
  const match = VERSIONED_PATH.exec(contentPath || "");
  if (match?.[1] === String(testId)) {
    // Instruction preparation never creates an attempt.
    void readVersionedContent(contentPath, match, { warming: true }).catch(
      () => {},
    );
    return;
  }
  const legacy = /^storage\/tests\/([1-9]\d*)\.json$/.exec(contentPath || "");
  if (!useSupabase() || legacy?.[1] !== String(testId)) return;
  const key = legacyCacheKey(legacy[1]);
  if (
    verifiedContent.has(key) ||
    pendingContent.has(key) ||
    pendingContent.size >= MAX_WARM_READS
  )
    return;
  // Warming may populate an ETag, but the subsequent attempt must still
  // make its own conditional read. Never reuse a speculative pending read.
  const pending = readPrivate(legacy[1]);
  pendingContent.set(key, pending);
  void pending
    .finally(() => {
      if (pendingContent.get(key) === pending) pendingContent.delete(key);
    })
    .catch(() => {});
}

async function saveVersionedTestContent(testId, content) {
  const id = String(testId);
  if (
    !/^[1-9]\d*$/.test(id) ||
    String(content?.testId) !== id ||
    !Array.isArray(content?.sections)
  )
    throw new Error("Invalid test content identity");
  const raw = JSON.stringify(content);
  const digest = digestOf(raw);
  const contentPath = versionedPath(id, digest);
  if (useSupabase()) {
    // Upsert of identical digest-addressed bytes is idempotent; any changed
    // payload has a different key and cannot replace this published version.
    await privateObject(
      "POST",
      `test-content/versions/${id}/${digest}.json`,
      raw,
    );
  } else if (isS3Mode()) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    await client.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: `tests/versions/${id}/${digest}.json`,
        Body: raw,
        ContentType: "application/json",
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
  } else {
    const dir = path.join(PRIVATE_DIR, id);
    await fs.mkdir(dir, { recursive: true });
    const destination = path.join(dir, `${digest}.json`);
    try {
      await fs.writeFile(destination, raw, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      verifyVersionedContent(
        await fs.readFile(destination, "utf8"),
        id,
        digest,
      );
    }
  }
  return contentPath;
}

// Mounted before /storage static serving. Decode exactly as a file server
// would, then normalize separators so encoded test paths cannot reach keys.
function guardTestContentStatic(req, res, next) {
  let normalized;
  try {
    normalized = path.posix.normalize(
      decodeURIComponent(req.path).replace(/\\/g, "/"),
    );
  } catch {
    return res.status(400).end();
  }
  if (/^\/tests(?:\/|$)/i.test(normalized)) {
    return res.status(404).set("Cache-Control", "no-store").end();
  }
  return next();
}

async function ensureDir() {
  await fs.mkdir(STORAGE_DIR, { recursive: true });
}

function filePathFor(testId) {
  return path.join(STORAGE_DIR, `${testId}.json`);
}

function relativePathFor(testId) {
  return `storage/tests/${testId}.json`;
}

function s3KeyFor(testId) {
  return `tests/${testId}.json`;
}

function isS3Mode() {
  return (
    (process.env.STORAGE_PROVIDER || "local").toLowerCase() === "s3" &&
    process.env.S3_BUCKET
  );
}

// Use a separate private bucket for answer keys, independent of public assets.
function useSupabase() {
  return (
    (
      process.env.TEST_CONTENT_PROVIDER ||
      process.env.STORAGE_PROVIDER ||
      "local"
    ).toLowerCase() === "supabase"
  );
}

async function privateObject(
  method,
  suffix,
  body,
  allowMissing = false,
  transport = {},
) {
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const base = process.env.SUPABASE_URL;
  if (!key || !base || new URL(base).protocol !== "https:") {
    throw new Error("Private test storage requires Supabase configuration");
  }
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  if (transport.ifNoneMatch) {
    headers["If-None-Match"] = transport.ifNoneMatch;
    headers["Cache-Control"] = "no-cache";
  }
  if (method === "POST" && suffix.startsWith("test-content/")) {
    headers["x-upsert"] = "true";
  }
  const response = await fetch(new URL(`/storage/v1/object/${suffix}`, base), {
    method,
    headers,
    body,
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status === 304 && transport.ifNoneMatch) {
    return { notModified: true };
  }
  if (!response.ok) {
    const info = await response.json().catch(() => ({}));
    if (
      allowMissing &&
      (response.status === 404 ||
        info?.code === "NoSuchKey" ||
        String(info?.statusCode) === "404")
    )
      return null;
    throw new Error(`Test storage request failed (${response.status})`);
  }
  return transport.raw
    ? { raw: await response.text(), etag: response.headers.get("etag") }
    : response.json();
}

function objectKey(id) {
  if (!/^[1-9]\d*$/.test(String(id))) throw new Error("Invalid test ID");
  return `test-content/${id}.json`;
}

// A mutable path is never trusted without a fresh upstream response.
// Strong ETag revalidation permits a 304 to reuse bytes, not a TTL-based
// stale cache. Providers without ETag support always return a full body.
const legacyCacheKey = (id) => `${storageScope()}:legacy:${id}`;
const strongEtag = (value) =>
  typeof value === "string" &&
  value.length <= 256 &&
  /^"[^"\r\n]*"$/.test(value);

function forgetVerified(key) {
  const old = verifiedContent.get(key);
  if (!old) return;
  cacheBytes -= old.bytes;
  verifiedContent.delete(key);
}

async function readPrivate(id) {
  const cacheKey = legacyCacheKey(id);
  const prior = verifiedContent.get(cacheKey);
  const response = await privateObject(
    "GET",
    `authenticated/${objectKey(id)}`,
    undefined,
    true,
    { raw: true, ...(prior?.etag ? { ifNoneMatch: prior.etag } : {}) },
  );
  if (response === null) {
    forgetVerified(cacheKey);
    // Preserve existing local files during migration. Never mask auth or network errors.
    return JSON.parse(await fs.readFile(filePathFor(id), "utf8"));
  }
  const raw = response.notModified ? prior.raw : response.raw;
  const data = JSON.parse(raw);
  if (String(data.testId) !== String(id) || !Array.isArray(data.sections)) {
    forgetVerified(cacheKey);
    throw new Error("Stored test identity or sections are invalid");
  }
  const etag = response.notModified ? prior.etag : response.etag;
  if (strongEtag(etag)) rememberVerified(cacheKey, raw, etag);
  else forgetVerified(cacheKey);
  return data;
}

const MAX_S3_CLIENTS = 8;
const s3ClientCache = new Map();

async function getS3Client() {
  const endpoint = process.env.S3_ENDPOINT || "";
  const region = process.env.AWS_REGION || "auto";
  const forcePathStyle = false;
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID || "";
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  const sessionToken = process.env.AWS_SESSION_TOKEN;
  const credentialHash = digestOf(
    JSON.stringify([accessKeyId, secretAccessKey, sessionToken]),
  );
  const cacheKey = `${endpoint}|${region}|${forcePathStyle}|${credentialHash}`;
  const cached = s3ClientCache.get(cacheKey);
  if (cached) return cached;

  const { S3Client } = await import("@aws-sdk/client-s3");
  const existing = s3ClientCache.get(cacheKey);
  if (existing) return existing;

  const clientConfig = {
    region,
    credentials: {
      accessKeyId,
      secretAccessKey,
      ...(sessionToken ? { sessionToken } : {}),
    },
    requestHandler: {
      connectionTimeout: 5000,
      requestTimeout: 60000,
      throwOnRequestTimeout: true,
      socketTimeout: 60000,
    },
  };
  if (endpoint) {
    clientConfig.endpoint = endpoint;
  }
  const client = new S3Client(clientConfig);
  if (s3ClientCache.size >= MAX_S3_CLIENTS) {
    const oldestKey = s3ClientCache.keys().next().value;
    s3ClientCache.delete(oldestKey);
  }
  s3ClientCache.set(cacheKey, client);
  return client;
}

async function saveTestContent(testId, content) {
  if (useSupabase()) {
    if (String(content.testId) !== String(testId))
      throw new Error("Test ID mismatch");
    await privateObject("POST", objectKey(testId), JSON.stringify(content));
    return relativePathFor(testId);
  }
  const json = JSON.stringify(content, null, 2);

  if (isS3Mode()) {
    const { PutObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const key = s3KeyFor(testId);
    await client.send(
      new PutObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
        Body: json,
        ContentType: "application/json",
      }),
      { abortSignal: AbortSignal.timeout(60000) },
    );
    return key;
  }

  await ensureDir();
  const filePath = filePathFor(testId);
  await fs.writeFile(filePath, json, "utf8");
  return relativePathFor(testId);
}

async function readTestContent(testId) {
  if (useSupabase()) return readPrivate(testId);
  if (isS3Mode()) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const key = s3KeyFor(testId);
    const body = await readS3Body(
      client,
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
      }),
    );
    return JSON.parse(body);
  }

  const filePath = filePathFor(testId);
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function readTestContentByPath(contentPath, expectedTestId) {
  const versioned = VERSIONED_PATH.exec(contentPath || "");
  if (versioned) {
    if (expectedTestId != null && versioned[1] !== String(expectedTestId)) {
      throw new Error("Stored test identity mismatch");
    }
    return readVersionedContent(contentPath, versioned);
  }
  const match = /^storage\/tests\/([1-9]\d*)\.json$/.exec(contentPath);
  if (match && useSupabase()) return readPrivate(match[1]);
  if (isS3Mode() && contentPath.startsWith("tests/")) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const body = await readS3Body(
      client,
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: contentPath,
      }),
    );
    return JSON.parse(body);
  }

  const resolvedBase = path.resolve(STORAGE_DIR);
  const filePath = path.resolve(BACKEND_ROOT, contentPath);
  if (!filePath.startsWith(resolvedBase + path.sep)) {
    throw new Error("Invalid test content path: path traversal blocked");
  }
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function deleteTestContent(testId) {
  if (useSupabase()) {
    await privateObject("DELETE", objectKey(testId));
    return true;
  }
  if (isS3Mode()) {
    const { DeleteObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: process.env.S3_BUCKET,
          Key: s3KeyFor(testId),
        }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
      return true;
    } catch {
      return false;
    }
  }

  const filePath = filePathFor(testId);
  try {
    await fs.unlink(filePath);
    return true;
  } catch {
    return false;
  }
}

async function testContentExists(testId) {
  if (useSupabase()) {
    try {
      await readPrivate(testId);
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }
  if (isS3Mode()) {
    const { HeadObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    try {
      await client.send(
        new HeadObjectCommand({
          Bucket: process.env.S3_BUCKET,
          Key: s3KeyFor(testId),
        }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
      return true;
    } catch {
      return false;
    }
  }

  const filePath = filePathFor(testId);
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function listTestContent() {
  if (useSupabase()) {
    const ids = [];
    for (let offset = 0; ; offset += 100) {
      const page = await privateObject(
        "POST",
        "list/test-content",
        JSON.stringify({
          prefix: "",
          limit: 100,
          offset,
          sortBy: { column: "name", order: "asc" },
        }),
      );
      for (const { name } of page) {
        if (/^[1-9]\d*\.json$/.test(name)) ids.push(name.slice(0, -5));
      }
      if (page.length < 100) return ids;
    }
  }
  if (isS3Mode()) {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const MAX_LIST_PAGES = 100;
    const ids = [];
    const seenTokens = new Set();
    let continuationToken;

    for (let page = 0; page < MAX_LIST_PAGES; page++) {
      const response = await client.send(
        new ListObjectsV2Command({
          Bucket: process.env.S3_BUCKET,
          Prefix: "tests/",
          ...(continuationToken
            ? { ContinuationToken: continuationToken }
            : {}),
        }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
      for (const obj of response.Contents || []) {
        const key = obj?.Key;
        if (key && key.endsWith(".json")) {
          ids.push(key.replace(/^tests\//, "").replace(/\.json$/, ""));
        }
      }
      if (!response.IsTruncated || !response.NextContinuationToken) break;
      if (seenTokens.has(response.NextContinuationToken)) break;
      seenTokens.add(response.NextContinuationToken);
      continuationToken = response.NextContinuationToken;
    }
    return ids;
  }

  await ensureDir();
  const files = await fs.readdir(STORAGE_DIR);
  return files
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));
}

export {
  saveTestContent,
  saveVersionedTestContent,
  warmTestContent,
  guardTestContentStatic,
  readTestContent,
  readTestContentByPath,
  deleteTestContent,
  testContentExists,
  listTestContent,
  relativePathFor,
  STORAGE_DIR,
};
