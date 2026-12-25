import path from "node:path";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import { fileURLToPath } from "node:url";
import { createDerivativeCache, digest } from "./imageDerivativeCache.js";
import {
  decodeAssetPath,
  isPublicProfilePath,
  resolveAssetFile,
} from "./imagePath.js";

const BACKEND_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const UPLOADS_ROOT = path.join(BACKEND_ROOT, "uploads");
const MAX_CONCURRENT_TRANSFORMS = 2;
const MAX_WAITERS = 16;
const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
let sharpPromise;
const getSharp = () =>
  (sharpPromise ||= import("sharp")
    .then((m) => m.default)
    .catch((error) => {
      sharpPromise = null;
      throw error;
    }));
const version = (stat) =>
  [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs]
    .map(String)
    .join(":");
const fail = (status, message) => Object.assign(new Error(message), { status });
const busy = (res) => {
  res.set("Retry-After", "1");
  return res
    .status(503)
    .json({ success: false, message: "Image transforms busy; retry shortly" });
};

export function createImageOptimization({
  uploadsRoot = UPLOADS_ROOT,
  cache = createDerivativeCache({
    forbiddenDirs: [
      uploadsRoot,
      path.join(BACKEND_ROOT, "storage"),
      path.join(BACKEND_ROOT, "public"),
    ],
  }),
  loadSharp = getSharp,
} = {}) {
  const inFlight = new Map();
  let active = 0;
  let waiters = 0;
  const middleware = async (req, res, next) => {
    const decoded = req.decodedAssetPath ?? decodeAssetPath(req.path);
    if (!decoded)
      return res
        .status(400)
        .json({ success: false, message: "Invalid image path" });
    if (!/\.(jpg|jpeg|png|gif|webp)$/i.test(decoded)) return next();
    const rawWidth = parseInt(req.query.w, 10);
    const width = rawWidth > 0 ? Math.min(rawWidth, 1200) : undefined;
    const quality = Math.min(Math.max(parseInt(req.query.q, 10) || 80, 1), 100);
    const requested = String(req.query.format || "webp").toLowerCase();
    const normalized = requested === "jpg" ? "jpeg" : requested;
    const format = ["webp", "jpeg", "png"].includes(normalized)
      ? normalized
      : "webp";
    if (!width && !(format === "webp" && req.query.format)) return next();
    // Authenticated scope comes ONLY from requireImageAuth, never a query/header.
    const scope =
      req.user?.id != null
        ? `user:${req.user.id}`
        : isPublicProfilePath(decoded)
          ? "public-profile"
          : null;
    if (!scope)
      return res.status(401).json({
        success: false,
        message: "Authentication required to view this asset",
      });
    res.set("Cache-Control", "private, no-store, must-revalidate");
    res.set("Vary", "Accept, Accept-Encoding, Cookie, Authorization");
    if (waiters >= MAX_WAITERS) return busy(res);
    waiters++;
    let source;
    try {
      const file = await resolveAssetFile(uploadsRoot, decoded);
      if (!file) throw fail(400, "Invalid image path");
      try {
        source = await fs.open(
          file,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
      } catch (error) {
        if (error.code === "ENOENT") return next();
        throw fail(400, "Invalid image source");
      }
      const stat = await source.stat({ bigint: true });
      if (!stat.isFile()) throw fail(400, "Invalid image source");
      if (!stat.size || stat.size > MAX_SOURCE_BYTES)
        throw fail(413, "Image source exceeds size limits or is empty");
      const sourceVersion = version(stat);
      const key = digest(
        JSON.stringify([
          "image-v2-sharp-0.35",
          scope,
          file,
          sourceVersion,
          width,
          quality,
          format,
        ]),
      );
      let buffer = await cache.get(key);
      if (!buffer) {
        // Recheck in-flight after asynchronous disk lookups. Coalesce identical
        // requests, with separate keys for users/versions/options.
        let pending = inFlight.get(key);
        if (!pending) {
          if (active >= MAX_CONCURRENT_TRANSFORMS) return busy(res);
          active++;
          pending = (async () => {
            // Fixed-size read prevents an in-place grow from allocating unbounded memory.
            const input = Buffer.alloc(Number(stat.size));
            let offset = 0;
            while (offset < input.length) {
              const { bytesRead } = await source.read(
                input,
                offset,
                input.length - offset,
                offset,
              );
              if (!bytesRead) throw fail(409, "Image changed; retry shortly");
              offset += bytesRead;
            }
            if (version(await source.stat({ bigint: true })) !== sourceVersion)
              throw fail(409, "Image changed; retry shortly");
            const sharp = await loadSharp();
            const pipeline = sharp(input, {
              limitInputPixels: 50_000_000,
              failOn: "error",
            });
            if (width)
              pipeline.resize({
                width,
                height: 12000,
                fit: "inside",
                withoutEnlargement: true,
              });
            if (format === "webp") pipeline.webp({ quality });
            else if (format === "png") pipeline.png({ quality });
            else pipeline.jpeg({ quality });
            const output = await pipeline.toBuffer();
            if (!output.length || output.length > MAX_OUTPUT_BYTES)
              throw fail(413, "Image derivative exceeds size limits");
            if (version(await source.stat({ bigint: true })) !== sourceVersion)
              throw fail(409, "Image changed; retry shortly");
            await cache.put(key, output);
            return output;
          })();
          inFlight.set(key, pending);
          const release = () => {
            inFlight.delete(key);
            active--;
          };
          pending.then(release, release);
        }
        buffer = await pending;
      }
      // Cache hits cannot resurrect deleted files or reflect in-place edits.
      const current = await fs.stat(file, { bigint: true }).catch(() => null);
      if (!current || version(current) !== sourceVersion)
        throw fail(409, "Image changed; retry shortly");
      res.set("Content-Type", `image/${format}`);
      return res.send(buffer);
    } catch (error) {
      // Never fall through to an unbounded or non-image original on transform failure.
      return res.status(error.status || 422).json({
        success: false,
        message: error.status ? error.message : "Unable to transform image",
      });
    } finally {
      await source?.close().catch(() => {});
      waiters--;
    }
  };
  return middleware;
}
// app-port5001.js loads dotenv after static imports, so initialize lazily.
let defaultMiddleware;
export default function imageOptimization(req, res, next) {
  defaultMiddleware ||= createImageOptimization();
  return defaultMiddleware(req, res, next);
}
