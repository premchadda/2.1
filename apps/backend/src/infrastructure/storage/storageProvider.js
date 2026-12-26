import fs from "fs/promises";
import path from "path";
import { createHash, randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { fileURLToPath } from "url";
import logger from "../logger/logger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const normalizeProviderName = () =>
  (process.env.STORAGE_PROVIDER || "local").toLowerCase();

// Strip path traversal sequences and non-safe characters.
// Forward slashes are NOT allowed — each part must be a single path segment.
const sanitizePathPart = (value = "") =>
  String(value)
    .replace(/\.\./g, "_") // block traversal
    .replace(/^[./\\]+|[./\\]+$/g, "") // trim leading/trailing dots and slashes
    .replace(
      // eslint-disable-next-line no-misleading-character-class
      /[^\w\u0900-\u097F\u0980-\u09FF\u0A00-\u0A7F\u0B00-\u0B7F\u0C00-\u0C7F\u0D00-\u0D7F._-]/gu,
      "_",
    );

const getLocalBaseUrl = () => {
  const isHttps = process.env.ENFORCE_HTTPS === "true";
  return (
    process.env.BASE_URL ||
    `${isHttps ? "https" : "http"}://localhost:${process.env.PORT || 5001}`
  );
};
const getS3Region = () => process.env.AWS_REGION || "ap-south-1";

const toSupabaseObjectPath = (key) =>
  key
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

const getStorageTypeFromMimeType = (mimeType = "") => {
  if (mimeType.startsWith("video/")) return "videos";
  if (mimeType === "application/pdf") return "pdfs";
  return "images";
};

// Build the object key. When a test/series scope is provided, the category
// becomes a hierarchical path like "tests/123" or "tests/123/questions" so
// that all assets belonging to one test live under a single prefix:
//   assets/tests/123/1234567890-q1.png
// Falls back to the previous flat "assets/<category>" layout.
export const buildObjectKey = (
  category,
  filename,
  { testId, testSeriesId, immutable } = {},
) => {
  const prefix = sanitizePathPart(process.env.STORAGE_BASE_PATH || "assets");
  const safeFilename = sanitizePathPart(filename || `asset-${Date.now()}`);
  let segment;
  const safeTestId = testId ? sanitizePathPart(String(testId)) : null;
  const safeSeriesId = testSeriesId
    ? sanitizePathPart(String(testSeriesId))
    : null;

  if (safeTestId && safeSeriesId) {
    segment = `series/${safeSeriesId}/tests/${safeTestId}`;
  } else if (safeTestId) {
    segment = `tests/${safeTestId}`;
  } else if (safeSeriesId) {
    segment = `series/${safeSeriesId}`;
  } else {
    segment = sanitizePathPart(category || "general");
  }
  return `${prefix}/${segment}/${immutable ? randomUUID() : Date.now()}-${safeFilename}`;
};

const readUploadedFile = async (file) => {
  if (file?.buffer) {
    return file.buffer;
  }

  if (file?.path) {
    return fs.readFile(file.path);
  }

  throw new Error("Uploaded file buffer/path not found");
};

const cleanupTempFile = async (file) => {
  if (!file?.path) return;
  try {
    await fs.unlink(file.path);
  } catch {
    // ignore temp cleanup failures
  }
};

const UPLOADS_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../uploads",
);

const ensureDir = async (dir) => {
  try {
    await fs.mkdir(dir, { recursive: true });
  } catch {
    /* exists */
  }
};

const uploadLocal = async (file, scope = {}) => {
  const storageType = getStorageTypeFromMimeType(file.mimetype);
  const rawName =
    file.filename || path.basename(file.path || "") || `asset-${Date.now()}`;
  const fileName =
    sanitizePathPart(
      `${scope.immutable ? `${randomUUID()}-` : ""}${rawName}`,
    ) || `asset-${Date.now()}`;
  const { testId, testSeriesId } = scope;

  // For scoped uploads, mirror the S3-style path on local disk:
  //   uploads/tests/<id>/questions/filename.jpg
  // For unscoped, keep the legacy flat layout (uploads/images/filename.jpg).
  let storageKey;
  let fullPath;
  if (testId) {
    const safeTestId = sanitizePathPart(String(testId));
    const scopedFolder = testSeriesId
      ? `series/${sanitizePathPart(String(testSeriesId))}/tests/${safeTestId}`
      : `tests/${safeTestId}`;
    storageKey = `${scopedFolder}/${fileName}`;
    const destDir = path.join(UPLOADS_ROOT, ...scopedFolder.split("/"));
    await ensureDir(destDir);
    fullPath = path.join(destDir, fileName);
  } else {
    storageKey = `${storageType}/${fileName}`;
    const destDir = path.join(UPLOADS_ROOT, storageType);
    await ensureDir(destDir);
    fullPath = path.join(destDir, fileName);
  }

  // Move from multer's destination to the scoped folder (if different) or write buffer
  if (file.buffer) {
    await fs.writeFile(fullPath, file.buffer);
  } else {
    const currentPath = file.path ? path.resolve(file.path) : null;
    const targetPath = path.resolve(fullPath);
    if (currentPath && currentPath !== targetPath) {
      try {
        await fs.rename(currentPath, targetPath);
      } catch {
        // cross-device rename — fall back to copy+unlink
        await fs.copyFile(currentPath, targetPath);
        await fs.unlink(currentPath).catch(() => {});
      }
    }
  }

  const publicUrl = `${getLocalBaseUrl()}/uploads/${storageKey.split("/").map(encodeURIComponent).join("/")}`;
  return {
    provider: "local",
    storageKey,
    storageType,
    publicUrl,
    signedUrl: publicUrl,
  };
};

const MAX_S3_CLIENTS = 8;
const s3ClientCache = new Map();

const getS3Client = () => {
  if (
    !process.env.S3_BUCKET ||
    !process.env.AWS_ACCESS_KEY_ID ||
    !process.env.AWS_SECRET_ACCESS_KEY
  ) {
    throw new Error(
      "Missing S3 configuration. Set S3_BUCKET, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY.",
    );
  }

  const endpoint = process.env.S3_ENDPOINT || "";
  const region = getS3Region();
  const forcePathStyle = false;
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY;
  const sessionToken = process.env.AWS_SESSION_TOKEN;
  // Same access-key ID with changed secret/session token must not reuse a
  // stale signing client. Keep credentials out of the cache key itself.
  const credentialHash = createHash("sha256")
    .update(JSON.stringify([accessKeyId, secretAccessKey, sessionToken]))
    .digest("hex");
  const cacheKey = `${endpoint}|${region}|${forcePathStyle}|${credentialHash}`;
  const cached = s3ClientCache.get(cacheKey);
  if (cached) return cached;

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
};

const toS3PublicUrl = (bucket, storageKey) => {
  const encodedKey = storageKey
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");

  if (process.env.S3_PUBLIC_URL) {
    return `${process.env.S3_PUBLIC_URL.replace(/\/$/, "")}/${encodedKey}`;
  }

  if (process.env.S3_ENDPOINT) {
    return `${process.env.S3_ENDPOINT.replace(/\/$/, "")}/${bucket}/${encodedKey}`;
  }

  return `https://${bucket}.s3.${getS3Region()}.amazonaws.com/${encodedKey}`;
};

const uploadS3 = async (file, category, scope = {}) => {
  const client = getS3Client();
  const body = await readUploadedFile(file);
  const storageKey = buildObjectKey(
    category,
    file.originalname || file.filename,
    scope,
  );
  const bucket = process.env.S3_BUCKET;
  const putCommandInput = {
    Bucket: bucket,
    Key: storageKey,
    Body: body,
    ContentType: file.mimetype,
  };

  if (process.env.S3_ACL) {
    putCommandInput.ACL = process.env.S3_ACL;
  }

  await client.send(new PutObjectCommand(putCommandInput), {
    abortSignal: AbortSignal.timeout(60000),
  });

  const signedUrl = await getSignedUrl(
    client,
    new GetObjectCommand({
      Bucket: bucket,
      Key: storageKey,
    }),
    {
      expiresIn: Number(process.env.SIGNED_URL_TTL_SECONDS || 3600),
    },
  );

  await cleanupTempFile(file);

  return {
    provider: "s3",
    storageKey,
    storageType: category,
    publicUrl: toS3PublicUrl(bucket, storageKey),
    signedUrl,
  };
};

const getSupabaseConfig = () => {
  const url = process.env.SUPABASE_URL;
  const serviceKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
  const bucket = process.env.SUPABASE_STORAGE_BUCKET;

  if (!url || !serviceKey || !bucket) {
    throw new Error(
      "Missing Supabase storage config. Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_STORAGE_BUCKET.",
    );
  }

  return { url: url.replace(/\/$/, ""), serviceKey, bucket };
};

const createSupabaseAuthHeaders = (serviceKey) => {
  const headers = { apikey: serviceKey };
  if (!String(serviceKey || "").startsWith("sb_secret_")) {
    headers.Authorization = `Bearer ${serviceKey}`;
  }
  return headers;
};

const createSupabaseHeaders = (
  serviceKey,
  mimeType = "application/octet-stream",
) => ({
  ...createSupabaseAuthHeaders(serviceKey),
  "x-upsert": "true",
  "Content-Type": mimeType,
});

const uploadSupabase = async (file, category, scope = {}) => {
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const body = await readUploadedFile(file);
  const storageKey = buildObjectKey(
    category,
    file.originalname || file.filename,
    scope,
  );
  const objectPath = toSupabaseObjectPath(storageKey);

  const uploadResponse = await fetch(
    `${url}/storage/v1/object/${bucket}/${objectPath}`,
    {
      method: "POST",
      headers: {
        ...createSupabaseHeaders(serviceKey, file.mimetype),
        "x-upsert": scope.immutable ? "false" : "true",
      },
      body,
      signal: AbortSignal.timeout(60000),
    },
  );

  if (!uploadResponse.ok) {
    const errorBody = await uploadResponse.text();
    throw new Error(`Supabase upload failed: ${errorBody}`);
  }

  const publicUrl = `${url}/storage/v1/object/public/${bucket}/${objectPath}`;

  let signedUrl = publicUrl;
  try {
    const signResponse = await fetch(
      `${url}/storage/v1/object/sign/${bucket}/${objectPath}`,
      {
        method: "POST",
        headers: {
          ...createSupabaseAuthHeaders(serviceKey),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          expiresIn: Number(process.env.SIGNED_URL_TTL_SECONDS || 3600),
        }),
        signal: AbortSignal.timeout(5000),
      },
    );
    if (signResponse.ok) {
      const signData = await signResponse.json();
      if (signData?.signedURL) {
        signedUrl = `${url}/storage/v1${signData.signedURL}`;
      }
    }
  } catch {
    // keep public URL fallback
  }

  await cleanupTempFile(file);

  return {
    provider: "supabase",
    storageKey,
    storageType: category,
    publicUrl,
    signedUrl,
  };
};

let hasLoggedLocalFallbackWarning = false;

const logLocalFallbackWarningIfNeeded = () => {
  if (!hasLoggedLocalFallbackWarning && process.env.NODE_ENV === "production") {
    hasLoggedLocalFallbackWarning = true;
    logger.warn(
      "[Storage] WARNING: Falling back to local filesystem storage. Uploaded files will be lost if this container is redeployed or scaled out.",
    );
  }
};

export const storeUploadedAssetFile = async (
  file,
  {
    category = "general",
    testId,
    testSeriesId,
    immutable = false,
    requireRemote = false,
  } = {},
) => {
  const provider = normalizeProviderName();
  const scope = { testId, testSeriesId, immutable };

  // STORAGE_FAIL_CLOSED=true: throw on remote-provider failure instead of
  // silently falling back to ephemeral local disk (prevents data-loss surprises).
  const failClosed =
    requireRemote || process.env.STORAGE_FAIL_CLOSED === "true";
  // Try configured provider first
  if (provider === "s3") {
    try {
      return await uploadS3(file, category, scope);
    } catch (error) {
      if (failClosed) throw error;
      logger.warn("S3 upload failed, falling back to local:", error.message);
    }
  }

  if (provider === "supabase") {
    try {
      return await uploadSupabase(file, category, scope);
    } catch (error) {
      if (failClosed) throw error;
      logger.warn(
        "Supabase upload failed, falling back to local:",
        error.message,
      );
    }
  }

  if (requireRemote) throw new Error("Remote upload storage is required");

  // Default to local storage — still build a test-scoped path so local
  // filesystem mirrors the S3/Supabase layout.
  logLocalFallbackWarningIfNeeded();
  return uploadLocal(file, scope);
};

// Single canonical uploads root: apps/backend/uploads. UPLOADS_BASE is kept as
// an alias so local delete paths resolve identically to upload paths.
const UPLOADS_BASE = UPLOADS_ROOT;

const deleteLocal = async (storageKey) => {
  if (!storageKey) return true;
  const resolvedUploads = path.resolve(UPLOADS_BASE);
  const fullPath = path.resolve(path.join(UPLOADS_BASE, storageKey));
  // Prevent path traversal: resolved path must be strictly within UPLOADS_BASE (not the directory itself)
  if (!fullPath.startsWith(resolvedUploads + path.sep)) {
    logger.error(
      `[Storage] Path traversal blocked: ${storageKey} resolves outside uploads dir`,
    );
    return false;
  }
  try {
    await fs.unlink(fullPath);
  } catch {
    // file may already be absent
  }
  return true;
};

const deleteS3 = async (storageKey) => {
  if (!storageKey) return true;
  const client = getS3Client();
  await client.send(
    new DeleteObjectCommand({
      Bucket: process.env.S3_BUCKET,
      Key: storageKey,
    }),
    { abortSignal: AbortSignal.timeout(15000) },
  );
  return true;
};

const deleteSupabase = async (storageKey) => {
  if (!storageKey) return true;
  const { url, serviceKey, bucket } = getSupabaseConfig();
  const objectPath = toSupabaseObjectPath(storageKey);
  const response = await fetch(
    `${url}/storage/v1/object/${bucket}/${objectPath}`,
    {
      method: "DELETE",
      headers: createSupabaseAuthHeaders(serviceKey),
      signal: AbortSignal.timeout(15000),
    },
  );
  return response.ok;
};

export const deleteStoredAssetFile = async (asset) => {
  const provider = asset?.metadata?.provider || normalizeProviderName();
  const storageKey = asset?.metadata?.storageKey;

  if (!storageKey) return true;

  if (provider === "s3") {
    return deleteS3(storageKey);
  }
  if (provider === "supabase") {
    return deleteSupabase(storageKey);
  }

  return deleteLocal(storageKey);
};

export const resolveAssetAccessUrl = (asset) => {
  if (!asset) return null;
  return asset?.metadata?.signedUrl || asset?.url || null;
};

export const resolveFreshAssetAccessUrl = async (asset) => {
  const { provider, storageKey, versionId } = asset?.metadata || {};
  if (!versionId || !storageKey || provider === "local")
    return resolveAssetAccessUrl(asset);
  const expiresIn = Number(process.env.SIGNED_URL_TTL_SECONDS || 3600);
  if (provider === "s3") {
    return getSignedUrl(
      getS3Client(),
      new GetObjectCommand({
        Bucket: process.env.S3_BUCKET,
        Key: storageKey,
      }),
      { expiresIn },
    );
  }
  if (provider === "supabase") {
    const { url, serviceKey, bucket } = getSupabaseConfig();
    const response = await fetch(
      `${url}/storage/v1/object/sign/${bucket}/${toSupabaseObjectPath(storageKey)}`,
      {
        method: "POST",
        headers: {
          ...createSupabaseAuthHeaders(serviceKey),
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ expiresIn }),
        signal: AbortSignal.timeout(5000),
      },
    );
    if (!response.ok)
      throw new Error(`Supabase asset signing failed (${response.status})`);
    const { signedURL } = await response.json();
    return signedURL ? `${url}/storage/v1${signedURL}` : null;
  }
  return null;
};
