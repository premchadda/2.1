import multer from "multer";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { fileURLToPath } from "url";
import { dirname } from "path";
import logger from "../logger/logger.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ===== FILE UPLOAD SECURITY (Issue #5) =====
// Reduced max file size from 500MB to reasonable limits
const MAX_FILE_SIZE_IMAGE = 10 * 1024 * 1024; // 10MB for images
const MAX_FILE_SIZE_PDF = 50 * 1024 * 1024; // 50MB for PDFs
const MAX_FILE_SIZE_VIDEO = 100 * 1024 * 1024; // 100MB for videos (reduced from 500MB)
const DEFAULT_MAX_SIZE = 10 * 1024 * 1024; // 10MB default for non-video routes

// Allowed file extensions (additional validation beyond MIME type)
const ALLOWED_EXTENSIONS = {
  image: [".jpg", ".jpeg", ".png", ".gif", ".webp"],
  pdf: [".pdf"],
  video: [".mp4", ".webm", ".mkv"],
  document: [".json", ".csv", ".xlsx", ".xls"],
};

// File magic numbers for content validation
const FILE_SIGNATURES = {
  "image/jpeg": [0xff, 0xd8, 0xff],
  "image/jpg": [0xff, 0xd8, 0xff],
  "image/png": [0x89, 0x50, 0x4e, 0x47],
  "image/gif": [0x47, 0x49, 0x46, 0x38],
  "application/pdf": [0x25, 0x50, 0x44, 0x46], // %PDF
};

const isDocumentMime = (mime = "") =>
  ["application/json", "text/csv", "text/plain"].includes(mime) ||
  mime.includes("spreadsheet") ||
  mime.includes("ms-excel") ||
  mime.includes("officedocument");

let resolvedDirs = null;

// Create upload directories function asynchronously and lazily
async function ensureUploadDirs() {
  if (resolvedDirs) return resolvedDirs;

  const uploadsDir = path.join(__dirname, "../../../uploads");
  const videosDir = path.join(uploadsDir, "videos");
  const pdfsDir = path.join(uploadsDir, "pdfs");
  const imagesDir = path.join(uploadsDir, "images");
  const docsDir = path.join(uploadsDir, "docs");

  const dirsList = [uploadsDir, videosDir, pdfsDir, imagesDir, docsDir];
  for (const dir of dirsList) {
    if (!fs.existsSync(dir)) {
      await fs.promises.mkdir(dir, { recursive: true });
    }
  }

  resolvedDirs = { uploadsDir, videosDir, pdfsDir, imagesDir, docsDir };
  return resolvedDirs;
}

// Generate secure random filename using UUID
const generateSecureFilename = (originalExt) => {
  const uuid = crypto.randomUUID();
  const ext = originalExt.toLowerCase();
  return `${uuid}${ext}`;
};

// Validate file content by checking magic numbers
const validateFileContent = (filePath, mimetype) => {
  let fd;
  try {
    const buffer = Buffer.alloc(12);
    fd = fs.openSync(filePath, "r");
    const bytesRead = fs.readSync(fd, buffer, 0, 12, 0);

    if (mimetype === "image/webp") {
      // WebP starts with RIFF (0x52, 0x49, 0x46, 0x46) and at offset 8 has WEBP (0x57, 0x45, 0x42, 0x50)
      return (
        bytesRead >= 12 &&
        buffer[0] === 0x52 &&
        buffer[1] === 0x49 &&
        buffer[2] === 0x46 &&
        buffer[3] === 0x46 &&
        buffer[8] === 0x57 &&
        buffer[9] === 0x45 &&
        buffer[10] === 0x42 &&
        buffer[11] === 0x50
      );
    }

    if (
      mimetype ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    ) {
      // XLSX is a ZIP archive (PK\x03\x04)
      return (
        bytesRead >= 4 &&
        buffer[0] === 0x50 &&
        buffer[1] === 0x4b &&
        buffer[2] === 0x03 &&
        buffer[3] === 0x04
      );
    }
    if (mimetype === "application/vnd.ms-excel") {
      // Legacy XLS is OLE2 CFBF (D0 CF 11 E0)
      return (
        bytesRead >= 4 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
      );
    }
    if (mimetype === "video/mp4") {
      // ISO BMFF MP4 has 'ftyp' at offset 4..7
      return (
        bytesRead >= 8 &&
        buffer[4] === 0x66 &&
        buffer[5] === 0x74 &&
        buffer[6] === 0x79 &&
        buffer[7] === 0x70
      );
    }
    if (mimetype === "video/webm" || mimetype === "video/x-matroska") {
      // EBML header (1A 45 DF A3)
      return (
        bytesRead >= 4 &&
        buffer[0] === 0x1a &&
        buffer[1] === 0x45 &&
        buffer[2] === 0xdf &&
        buffer[3] === 0xa3
      );
    }

    const signature = FILE_SIGNATURES[mimetype];
    if (!signature) {
      // For images or PDFs without a known signature, fail closed
      if (mimetype.startsWith("image/") || mimetype === "application/pdf") {
        return false;
      }
      // For plain text formats (csv, json), accept based on extension
      return true;
    }

    if (bytesRead < signature.length) return false;
    for (let i = 0; i < signature.length; i++) {
      if (buffer[i] !== signature[i]) {
        return false;
      }
    }
    return true;
  } catch (error) {
    logger.error("File content validation error:", error.message);
    return false;
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
    }
  }
};

// Get max file size based on file type.
// Fallback keeps 10MB for unknown types; any video mimetype resolves to the
// 100MB video budget above (video routes additionally override the multer
// instance limit via createUploadMiddleware).
const getMaxFileSize = (mimetype = "") => {
  if (mimetype.startsWith("image/")) return MAX_FILE_SIZE_IMAGE;
  if (mimetype === "application/pdf") return MAX_FILE_SIZE_PDF;
  if (mimetype.startsWith("video/")) return MAX_FILE_SIZE_VIDEO;
  return DEFAULT_MAX_SIZE; // 10MB default for non-video routes
};

// Storage configuration
const storage = multer.diskStorage({
  destination: async (req, file, cb) => {
    try {
      const dirs = await ensureUploadDirs();
      let uploadPath = dirs.uploadsDir;

      // Determine destination based on file type
      if (file.mimetype.startsWith("video/")) {
        uploadPath = dirs.videosDir;
      } else if (file.mimetype === "application/pdf") {
        uploadPath = dirs.pdfsDir;
      } else if (file.mimetype.startsWith("image/")) {
        uploadPath = dirs.imagesDir;
      } else if (isDocumentMime(file.mimetype)) {
        uploadPath = dirs.docsDir;
      }

      cb(null, uploadPath);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    // ===== SECURITY: Use UUID-based filenames (Issue #5) =====
    // Don't use original filename to prevent information leakage
    const ext = path.extname(file.originalname).toLowerCase();

    // Validate extension
    let fileType = "other";
    if (file.mimetype.startsWith("image/")) fileType = "image";
    else if (file.mimetype === "application/pdf") fileType = "pdf";
    else if (file.mimetype.startsWith("video/")) fileType = "video";
    else if (isDocumentMime(file.mimetype)) fileType = "document";

    if (!ALLOWED_EXTENSIONS[fileType]?.includes(ext)) {
      return cb(
        new Error(`File extension ${ext} not allowed for ${fileType}`),
        false,
      );
    }

    const secureFilename = generateSecureFilename(ext);
    cb(null, secureFilename);
  },
});

// File filter with enhanced validation
const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    "image/jpeg",
    "image/jpg",
    "image/png",
    "image/gif",
    "image/webp",
    "application/pdf",
    "video/mp4",
    "video/webm",
    "video/mkv",
    "application/json",
    "text/csv",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
  ];

  // Check MIME type
  if (!allowedTypes.includes(file.mimetype)) {
    return cb(new Error(`File type ${file.mimetype} not allowed`), false);
  }

  // Check extension matches MIME type
  const ext = path.extname(file.originalname).toLowerCase();
  let expectedExtensions = [];

  if (file.mimetype.startsWith("image/")) {
    expectedExtensions = ALLOWED_EXTENSIONS.image;
  } else if (file.mimetype === "application/pdf") {
    expectedExtensions = ALLOWED_EXTENSIONS.pdf;
  } else if (file.mimetype.startsWith("video/")) {
    expectedExtensions = ALLOWED_EXTENSIONS.video;
  } else if (
    ["application/json", "text/csv"].includes(file.mimetype) ||
    file.mimetype.includes("spreadsheet")
  ) {
    expectedExtensions = ALLOWED_EXTENSIONS.document;
  }

  if (!expectedExtensions.includes(ext)) {
    return cb(
      new Error(
        `File extension ${ext} does not match MIME type ${file.mimetype}`,
      ),
      false,
    );
  }

  cb(null, true);
};

// Multer instance with dynamic file size limits
export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: DEFAULT_MAX_SIZE, // 10MB default; video routes override to MAX_FILE_SIZE_VIDEO
    files: 5, // Limit number of files per request
  },
});

// Memory storage for bulk uploads that need buffer access (JSON, CSV, Excel)
export const memoryUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit should be plenty for data files
    files: 1,
  },
});

// Create upload middleware with specific file size limit
// fileType can be a MIME type (e.g. 'application/pdf') or a category (e.g. 'image', 'video')
export const createUploadMiddleware = (fileType) => {
  // If already a full MIME type, use it directly; otherwise append '/' for category matching
  const mimeLookup = {
    image: "image/jpeg",
    pdf: "application/pdf",
    video: "video/mp4",
    document: "application/json",
  };
  const mimeType =
    mimeLookup[fileType] ||
    (fileType.includes("/") ? fileType : fileType + "/");
  const maxSize = getMaxFileSize(mimeType);
  return multer({
    storage,
    fileFilter,
    limits: {
      fileSize: maxSize,
      files: 1,
    },
  });
};

// Helper to get file URL
export const getFileUrl = (filename, type) => {
  const isHttps = process.env.ENFORCE_HTTPS === "true";
  const baseUrl =
    process.env.BASE_URL || `${isHttps ? "https" : "http"}://localhost:5001`;
  return `${baseUrl}/uploads/${type}/${filename}`;
};

// Export validation functions for use in routes
export { validateFileContent, getMaxFileSize, ALLOWED_EXTENSIONS };
