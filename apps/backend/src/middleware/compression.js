import zlib from "node:zlib";
import compression from "compression";

const THRESHOLD_BYTES = 1024;
const ZSTD_LEVEL = 1;
const BROTLI_LEVEL = 4;
const HAS_ZSTD =
  typeof zlib.createZstdCompress === "function" &&
  typeof zlib.constants?.ZSTD_c_compressionLevel === "number";
const HAS_BROTLI =
  typeof zlib.createBrotliCompress === "function" &&
  typeof zlib.constants?.BROTLI_PARAM_QUALITY === "number";

const COMPRESSIBLE_RE =
  /^(?:text\/(?!event-stream\b)|application\/(?:json|javascript|xml|xhtml\+xml|rss\+xml|atom\+xml|ld\+json)|image\/svg\+xml)/i;
const NO_TRANSFORM_RE = /(?:^|,)\s*no-transform\s*(?:,|$)/i;

// SEC: Compression can no longer be disabled by a client-supplied
// `x-no-compression` header. Rely solely on Accept-Encoding negotiation,
// response content-type, Cache-Control: no-transform, and size threshold.
const gzipFallback = compression({
  level: 4,
  threshold: THRESHOLD_BYTES,
  filter: (req, res) => {
    const ct = String(res.getHeader("Content-Type") || "");
    if (/^text\/event-stream\b/i.test(ct)) return false;
    const cc = String(res.getHeader("Cache-Control") || "");
    if (NO_TRANSFORM_RE.test(cc)) return false;
    return COMPRESSIBLE_RE.test(ct) || compression.filter(req, res);
  },
});

const parseAcceptedEncodings = (header = "") => {
  const map = new Map();
  for (const part of String(header).split(",")) {
    const [rawName, ...params] = part.trim().split(";");
    const name = rawName.trim().toLowerCase();
    if (!name) continue;
    let q = 1;
    for (const p of params) {
      const m = /^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(p);
      if (m) {
        const parsed = Number(m[1]);
        q = Number.isFinite(parsed) ? parsed : 0;
      }
    }
    if (q > 0) map.set(name, q);
  }
  return map;
};

const pickModernEncoding = (req) => {
  const accepted = parseAcceptedEncodings(req.headers?.["accept-encoding"]);
  const zstdQ = HAS_ZSTD ? (accepted.get("zstd") ?? 0) : 0;
  const brQ = HAS_BROTLI ? (accepted.get("br") ?? 0) : 0;
  const gzipQ = accepted.get("gzip") ?? 0;

  if (zstdQ > 0 && zstdQ >= brQ && zstdQ >= gzipQ) return "zstd";
  if (brQ > 0 && brQ >= gzipQ) return "br";
  return null;
};

const appendVaryAcceptEncoding = (res) => {
  const existing = res.getHeader?.("Vary");
  if (!existing) {
    res.setHeader("Vary", "Accept-Encoding");
    return;
  }
  const str = Array.isArray(existing) ? existing.join(", ") : String(existing);
  if (!/\baccept-encoding\b/i.test(str)) {
    res.setHeader("Vary", `${str}, Accept-Encoding`);
  }
};

const isResponseCompressible = (req, res) => {
  if (req.method === "HEAD") return false;
  if (res.getHeader("Content-Encoding")) return false;
  const cc = String(res.getHeader("Cache-Control") || "");
  if (NO_TRANSFORM_RE.test(cc)) return false;
  const cl = Number(res.getHeader("Content-Length"));
  if (Number.isFinite(cl) && cl > 0 && cl < THRESHOLD_BYTES) return false;
  const ct = String(res.getHeader("Content-Type") || "");
  if (!ct || /^text\/event-stream\b/i.test(ct)) return false;
  return COMPRESSIBLE_RE.test(ct);
};

const createCompressor = (encoding) => {
  if (encoding === "zstd") {
    return zlib.createZstdCompress({
      params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL },
    });
  }
  return zlib.createBrotliCompress({
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_LEVEL },
  });
};

const toBuffer = (chunk, enc) => {
  if (chunk == null) return null;
  if (Buffer.isBuffer(chunk)) return chunk;
  if (typeof chunk === "string") return Buffer.from(chunk, enc || "utf8");
  return Buffer.from(chunk);
};

const compressionMiddleware = (req, res, next) => {
  appendVaryAcceptEncoding(res);
  const encoding = pickModernEncoding(req);
  if (!encoding) return gzipFallback(req, res, next);

  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  const origFlush =
    typeof res.flush === "function" ? res.flush.bind(res) : null;
  let compressor = null;
  let bypassed = false;
  let headersSentForStream = false;

  const restore = () => {
    res.write = origWrite;
    res.end = origEnd;
    if (origFlush) res.flush = origFlush;
    else delete res.flush;
  };

  res.flush = () => {
    if (
      compressor &&
      !compressor.destroyed &&
      typeof compressor.flush === "function"
    ) {
      const flushFlag =
        encoding === "zstd"
          ? zlib.constants.ZSTD_e_flush
          : zlib.constants.BROTLI_OPERATION_FLUSH;
      compressor.flush(flushFlag);
    } else if (origFlush) {
      origFlush();
    }
  };

  const startStream = () => {
    if (compressor || bypassed) return compressor;
    if (!isResponseCompressible(req, res)) {
      bypassed = true;
      restore();
      return null;
    }
    res.removeHeader("Content-Length");
    res.setHeader("Content-Encoding", encoding);
    headersSentForStream = true;
    compressor = createCompressor(encoding);
    compressor.on("data", (buf) => {
      if (!res.destroyed && !res.writableEnded) origWrite(buf);
    });
    compressor.on("end", () => {
      if (!res.destroyed && !res.writableEnded) origEnd();
    });
    compressor.on("error", () => {
      if (!res.destroyed && !res.writableEnded) origEnd();
    });
    res.once("close", () => {
      if (compressor && !compressor.destroyed) compressor.destroy();
    });
    return compressor;
  };

  res.write = (chunk, enc, cb) => {
    if (bypassed) return origWrite(chunk, enc, cb);
    const stream = startStream();
    if (!stream) return origWrite(chunk, enc, cb);
    const buf = toBuffer(chunk, typeof enc === "string" ? enc : undefined);
    if (!buf || buf.length === 0) {
      if (typeof enc === "function") enc();
      else if (typeof cb === "function") cb();
      return true;
    }
    return stream.write(buf, typeof enc === "function" ? enc : cb);
  };

  res.end = (chunk, enc, cb) => {
    const callback =
      typeof chunk === "function"
        ? chunk
        : typeof enc === "function"
          ? enc
          : cb;
    const dataEnc = typeof enc === "string" ? enc : undefined;
    const payload =
      typeof chunk === "function" ? null : toBuffer(chunk, dataEnc);

    if (bypassed) {
      restore();
      return origEnd(chunk, enc, cb);
    }

    // Fast single-buffer path: apply threshold check accurately before committing headers.
    if (!headersSentForStream) {
      if (
        !payload ||
        payload.length < THRESHOLD_BYTES ||
        !isResponseCompressible(req, res)
      ) {
        bypassed = true;
        restore();
        return origEnd(chunk, enc, cb);
      }
      const compressFn =
        encoding === "zstd" ? zlib.zstdCompress : zlib.brotliCompress;
      const opts =
        encoding === "zstd"
          ? { params: { [zlib.constants.ZSTD_c_compressionLevel]: ZSTD_LEVEL } }
          : { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BROTLI_LEVEL } };
      res.removeHeader("Content-Length");
      res.setHeader("Content-Encoding", encoding);
      restore();
      compressFn(payload, opts, (err, compressed) => {
        if (res.destroyed || res.writableEnded) {
          callback?.();
          return;
        }
        if (err) {
          res.removeHeader("Content-Encoding");
          origEnd(payload, callback);
          return;
        }
        res.setHeader("Content-Length", String(compressed.length));
        origEnd(compressed, callback);
      });
      return res;
    }

    restore();
    if (callback) compressor.once("end", callback);
    if (payload && payload.length > 0) compressor.write(payload);
    compressor.end();
    return res;
  };

  return next();
};

export default compressionMiddleware;
