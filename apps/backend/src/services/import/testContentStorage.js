import fs from "fs/promises";
import path from "path";

import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, "..", "..", "..");
const STORAGE_DIR = path.join(BACKEND_ROOT, "storage", "tests");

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
  return (process.env.TEST_CONTENT_PROVIDER || process.env.STORAGE_PROVIDER || "local")
    .toLowerCase() === "supabase";
}

async function privateObject(method, suffix, body, allowMissing = false) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const base = process.env.SUPABASE_URL;
  if (!key || !base || new URL(base).protocol !== "https:") {
    throw new Error("Private test storage requires Supabase configuration");
  }
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = `Bearer ${key}`;
  if (method === "POST" && suffix.startsWith("test-content/")) {
    headers["x-upsert"] = "true";
  }
  const response = await fetch(new URL(`/storage/v1/object/${suffix}`, base), {
    method, headers, body, redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const info = await response.json().catch(() => ({}));
    if (allowMissing && (response.status === 404 || info?.code === "NoSuchKey" ||
      String(info?.statusCode) === "404")) return null;
    throw new Error(`Test storage request failed (${response.status})`);
  }
  return response.json();
}

function objectKey(id) {
  if (!/^[1-9]\d*$/.test(String(id))) throw new Error("Invalid test ID");
  return `test-content/${id}.json`;
}

async function readPrivate(id) {
  const data = await privateObject("GET", `authenticated/${objectKey(id)}`, undefined, true);
  if (data === null) {
    // Preserve existing local files during migration. Never mask auth or network errors.
    return JSON.parse(await fs.readFile(filePathFor(id), "utf8"));
  }
  if (String(data.testId) !== String(id) || !Array.isArray(data.sections)) {
    throw new Error("Stored test identity or sections are invalid");
  }
  return data;
}

async function getS3Client() {
  const { S3Client } = await import("@aws-sdk/client-s3");
  const clientConfig = {
    region: process.env.AWS_REGION || "auto",
    credentials: {
      accessKeyId: process.env.AWS_ACCESS_KEY_ID,
      secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    },
  };
  if (process.env.S3_ENDPOINT) {
    clientConfig.endpoint = process.env.S3_ENDPOINT;
  }
  return new S3Client(clientConfig);
}

async function saveTestContent(testId, content) {
  if (useSupabase()) {
    if (String(content.testId) !== String(testId)) throw new Error("Test ID mismatch");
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
    const response = await client.send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: key,
      }),
    );
    const body = await response.Body.transformToString("utf8");
    return JSON.parse(body);
  }

  const filePath = filePathFor(testId);
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function readTestContentByPath(contentPath) {
  const match = /^storage\/tests\/([1-9]\d*)\.json$/.exec(contentPath);
  if (match && useSupabase()) return readPrivate(match[1]);
  if (isS3Mode() && contentPath.startsWith("tests/")) {
    const { GetObjectCommand } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const response = await client.send(
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: contentPath,
      }),
    );
    const body = await response.Body.transformToString("utf8");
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
      const page = await privateObject("POST", "list/test-content",
        JSON.stringify({ prefix: "", limit: 100, offset, sortBy: { column: "name", order: "asc" } }));
      for (const { name } of page) {
        if (/^[1-9]\d*\.json$/.test(name)) ids.push(name.slice(0, -5));
      }
      if (page.length < 100) return ids;
    }
  }
  if (isS3Mode()) {
    const { ListObjectsV2Command } = await import("@aws-sdk/client-s3");
    const client = await getS3Client();
    const response = await client.send(
      new ListObjectsV2Command({
        Bucket: process.env.S3_BUCKET,
        Prefix: "tests/",
      }),
    );
    return (response.Contents || [])
      .map((obj) => obj.Key)
      .filter((key) => key.endsWith(".json"))
      .map((key) => key.replace(/^tests\//, "").replace(/\.json$/, ""));
  }

  await ensureDir();
  const files = await fs.readdir(STORAGE_DIR);
  return files
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));
}

export {
  saveTestContent,
  readTestContent,
  readTestContentByPath,
  deleteTestContent,
  testContentExists,
  listTestContent,
  relativePathFor,
  STORAGE_DIR,
};
