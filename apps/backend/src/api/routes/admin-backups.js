import express from "express";
import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = path.resolve(__dirname, "..", "..", "..");
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import logger from "../../infrastructure/logger/logger.js";
import {
  protect,
  admin,
  clearAuthCaches,
} from "../../middleware/auth.middleware.js";
import { invalidateAdminPermissionsCache } from "../../middleware/admin-permission.middleware.js";
import {
  responseCache,
  invalidateResponseCache,
  clearAllResponseCaches,
} from "../../middleware/responseCache.middleware.js";

const router = express.Router();

// Keep the connection target explicit and credentials out of argv. Invalid
// DATABASE_URL fails closed instead of silently backing up a local socket.
import { buildLibpqConnectionEnv } from "../../infrastructure/database/libpqConnectionEnv.js";
const buildPgEnv = () => buildLibpqConnectionEnv(process.env.DATABASE_URL);

router.use(protect);
router.use(admin);

const IS_SERVERLESS = !!(
  process.env.VERCEL ||
  process.env.AWS_LAMBDA_FUNCTION_NAME ||
  process.env.NETLIFY ||
  process.env.SERVERLESS === "1"
);

const rejectOnServerless = (req, res, next) => {
  if (IS_SERVERLESS) {
    return res.status(501).json({
      success: false,
      message: "Backups are not supported on serverless platforms",
      code: "BACKUPS_UNSUPPORTED",
    });
  }
  next();
};

// Security helper: backup.fileName is stored in the DB and could be poisoned
// by a rogue admin action or SQL injection elsewhere. This strips any
// directory components and verifies the resolved path stays inside the
// backups directory, preventing path traversal on restore/delete/download.
const resolveBackupFilePath = (fileName) => {
  const backupDir = path.join(BACKEND_ROOT, "backups");
  const safeFileName = path.basename(fileName || "");
  if (!safeFileName || safeFileName !== (fileName || "")) return null;
  const filePath = path.join(backupDir, safeFileName);
  const resolvedBackupDir = path.resolve(backupDir);
  const resolvedFilePath = path.resolve(filePath);
  if (!resolvedFilePath.startsWith(resolvedBackupDir + path.sep)) return null;
  return filePath;
};

// ===== BACKUPS =====
// NOTE: This router is mounted at /backups in admin.js, so routes here are
// relative to /api/admin/backups. Do NOT prefix routes with "/backups".
router.get(
  "/",
  rejectOnServerless,
  responseCache("admin-backups", 60),
  async (req, res) => {
    try {
      const limit = Math.min(
        Math.max(parseInt(req.query.limit, 10) || 100, 1),
        500,
      );
      const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
      // For now, return empty list - in production this would query actual backup files
      const backups = await dbHelpers.find("backups", {}, limit, offset);
      res.json({ success: true, data: backups });
    } catch (error) {
      logger.error("List backups error:", error);
      res
        .status(500)
        .json({ success: false, message: "Internal server error" });
    }
  },
);

router.post("/", rejectOnServerless, async (req, res) => {
  try {
    const { name, type = "manual" } = req.body || {};
    if (name !== undefined && name !== null && typeof name !== "string") {
      return res.status(400).json({
        success: false,
        message: "Invalid backup name: must be a string",
      });
    }

    const backupNameRaw =
      name || `Backup_${new Date().toISOString().split("T")[0]}`;
    const backupName = backupNameRaw.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!/^[a-zA-Z0-9_-]+$/.test(backupName)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid backup name: only alphanumeric, underscore, and hyphen characters allowed",
      });
    }
    const timestamp = Date.now();
    const backupFile = `${backupName}_${timestamp}`;

    const { execFile } = await import("child_process");
    const fs = await import("fs");
    const path = await import("path");
    const backupDir = path.default.join(BACKEND_ROOT, "backups");
    if (!fs.default.existsSync(backupDir))
      fs.default.mkdirSync(backupDir, { recursive: true });

    // Only a genuine PostgreSQL archive is a restorable backup. The former
    // application-level INSERT export silently omitted tables/rows, decrypted
    // data through dbHelpers and cast native arrays to JSONB. Never mark such a
    // partial data export as a completed backup.
    const dumpFile = `${backupFile}.dump`;
    const filePath = path.default.join(backupDir, dumpFile);
    try {
      await new Promise((resolve, reject) => {
        execFile(
          "pg_dump",
          ["-Fc", "--no-password", "-f", filePath],
          { timeout: 300000, maxBuffer: 10 * 1024 * 1024, env: buildPgEnv() },
          (error) => (error ? reject(error) : resolve()),
        );
      });

      const stats = await fs.default.promises.stat(filePath);
      if (stats.size === 0) throw new Error("Empty PostgreSQL archive");

      const backupRecord = await dbHelpers.insertOne("backups", {
        name: backupName,
        type,
        status: "completed",
        format: "pg_dump_binary",
        fileName: dumpFile,
        fileSize: stats.size,
        createdBy: req.user?.id,
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      });

      Promise.allSettled([invalidateResponseCache("admin-backups")]).catch(
        () => {},
      );

      return res.status(201).json({
        success: true,
        data: backupRecord,
        message: `Database backup created successfully (${(stats.size / 1024 / 1024).toFixed(2)} MB)`,
      });
    } catch (err) {
      await fs.default.promises.rm(filePath, { force: true }).catch(() => {});
      logger.error({ err }, "[Backups] PostgreSQL backup failed");
      return res.status(503).json({
        success: false,
        code: "BACKUP_ARCHIVE_FAILED",
        message:
          "A restorable PostgreSQL backup could not be created. Check pg_dump availability and database connectivity; no partial backup was recorded.",
      });
    }
  } catch (error) {
    logger.error("[Backups] Backup creation failed:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// FIX: Delete backup record AND actual file
router.delete("/:id", rejectOnServerless, admin, async (req, res) => {
  try {
    const backup = await dbHelpers.findById("backups", req.params.id);
    if (!backup || backup.isActive === false) {
      return res
        .status(404)
        .json({ success: false, message: "Backup not found" });
    }

    const deleted = await dbHelpers.softDelete(
      "backups",
      req.params.id,
      req.user.id,
    );
    if (!deleted) {
      return res
        .status(404)
        .json({ success: false, message: "Backup not found" });
    }

    // Delete actual backup file only AFTER the DB soft-delete succeeds so a
    // DB failure never leaves a "completed" record pointing to a missing file.
    if (backup.fileName) {
      const fs = await import("fs");
      const filePath = resolveBackupFilePath(backup.fileName);
      if (!filePath) {
        logger.warn(
          `[Backups] Delete rejected: fileName "${backup.fileName}" contains path components`,
        );
      } else {
        await fs.default.promises.unlink(filePath).catch((err) => {
          if (err?.code !== "ENOENT") {
            logger.warn(
              { err },
              `[Backups] Failed to unlink backup file ${backup.fileName}`,
            );
          }
        });
        logger.info(`[Backups] Deleted file: ${backup.fileName}`);
      }
    }
    Promise.allSettled([invalidateResponseCache("admin-backups")]).catch(
      () => {},
    );
    res.json({
      success: true,
      message: "Backup and file deleted successfully",
    });
  } catch (error) {
    logger.error("Delete backup error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// FIX: Restore backup - execute SQL or pg_restore
router.post("/:id/restore", rejectOnServerless, admin, async (req, res) => {
  try {
    const backup = await dbHelpers.findById("backups", req.params.id);
    if (!backup || backup.isActive === false) {
      return res
        .status(404)
        .json({ success: false, message: "Backup not found" });
    }
    if (backup.status !== "completed") {
      return res
        .status(400)
        .json({ success: false, message: "Backup is not completed" });
    }

    if (backup.format !== "pg_dump_binary") {
      return res.status(409).json({
        success: false,
        code: "UNVERIFIED_BACKUP_FORMAT",
        message:
          "Legacy SQL exports are not verified restorable backups. Download for manual review or create a new PostgreSQL archive.",
      });
    }

    const fs = await import("fs");
    const { execFile } = await import("child_process");

    // Security: guard against path traversal via a poisoned backup.fileName.
    const filePath = resolveBackupFilePath(backup.fileName);
    if (!filePath) {
      logger.warn(
        `[Backups] Restore rejected: fileName "${backup.fileName}" contains path components`,
      );
      return res
        .status(400)
        .json({ success: false, message: "Invalid backup file name" });
    }

    if (!fs.default.existsSync(filePath)) {
      return res
        .status(404)
        .json({ success: false, message: "Backup file not found on disk" });
    }

    const pgEnv = buildPgEnv();

    // Roll back all restore changes if any command fails instead of reporting
    // a partially restored database as successful.
    await new Promise((resolve, reject) => {
      execFile(
        "pg_restore",
        [
          "--single-transaction",
          "--no-password",
          "--exit-on-error",
          "--clean",
          "--if-exists",
          "--no-owner",
          "--no-privileges",
          "--dbname",
          pgEnv.PGDATABASE || "postgres",
          filePath,
        ],
        { timeout: 600000, maxBuffer: 20 * 1024 * 1024, env: pgEnv },
        (error, stdout, stderr) => {
          if (error)
            reject(new Error(`pg_restore failed: ${stderr || error.message}`));
          else resolve();
        },
      );
    });

    // Post-restore security hardening:
    // 1. Revoke all pre-snapshot active sessions so users/admins must re-authenticate
    //    against the restored database state.
    try {
      await pool.query(
        "UPDATE user_sessions SET is_active = false WHERE is_active = true",
      );
    } catch (sessionErr) {
      logger.warn(
        { err: sessionErr },
        "[Backups] Failed to revoke pre-snapshot user_sessions after restore",
      );
    }

    // 2. Clear all L1 + Redis auth, RBAC, and response caches so stale
    //    pre-restore identities, permissions, and payloads are never served.
    clearAuthCaches(true);
    invalidateAdminPermissionsCache();
    await clearAllResponseCaches().catch(() => {});

    // Log restore action
    await dbHelpers.insertOne("activityLogs", {
      action: "backup_restored",
      tableName: "backups",
      recordId: backup.id,
      userId: req.user?.id,
      userName: req.user?.name || req.user?.email || "Admin",
      userEmail: req.user?.email || "",
      ipAddress: req.ip || req.connection?.remoteAddress || "",
      userAgent: req.headers["user-agent"] || "",
      oldData: null,
      newData: { backupName: backup.name, format: backup.format },
      timestamp: new Date().toISOString(),
    });

    res.json({
      success: true,
      message: `Database restored from backup: ${backup.name}`,
    });
  } catch (error) {
    logger.error("[Backups] Restore failed:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// FIX: Trigger actual database backup (POST /api/admin/backups/trigger)
router.post("/trigger", rejectOnServerless, admin, async (req, res) => {
  try {
    const { name, type = "manual" } = req.body || {};
    if (name !== undefined && name !== null && typeof name !== "string") {
      return res.status(400).json({
        success: false,
        message: "Invalid backup name: must be a string",
      });
    }
    const backupNameRaw =
      name || `Auto_Backup_${new Date().toISOString().split("T")[0]}`;
    const backupName = backupNameRaw.replace(/[^a-zA-Z0-9_-]/g, "_");
    if (!/^[a-zA-Z0-9_-]+$/.test(backupName)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid backup name: only alphanumeric, underscore, and hyphen characters allowed",
      });
    }
    const timestamp = Date.now();
    const backupFile = `${backupName}_${timestamp}`;

    const { execFile } = await import("child_process");
    const fs = await import("fs");
    const pathNode = await import("path");
    const backupDir = pathNode.default.join(BACKEND_ROOT, "backups");
    if (!fs.default.existsSync(backupDir))
      fs.default.mkdirSync(backupDir, { recursive: true });

    const pgEnv = buildPgEnv();
    const dumpFile = `${backupFile}.dump`;
    const filePath = pathNode.default.join(backupDir, dumpFile);

    try {
      await new Promise((resolve, reject) => {
        execFile(
          "pg_dump",
          ["-Fc", "--no-password", "-f", filePath],
          { timeout: 300000, maxBuffer: 10 * 1024 * 1024, env: pgEnv },
          (error, stdout, stderr) => {
            if (error)
              reject(new Error(`pg_dump failed: ${stderr || error.message}`));
            else resolve();
          },
        );
      });

      const stats = await fs.default.promises.stat(filePath);
      if (stats.size === 0) throw new Error("Empty PostgreSQL archive");

      const backupRecord = await dbHelpers.insertOne("backups", {
        name: backupName,
        type,
        status: "completed",
        format: "pg_dump_binary",
        fileName: dumpFile,
        fileSize: stats.size,
        createdBy: req.user?.id,
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      });

      Promise.allSettled([invalidateResponseCache("admin-backups")]).catch(
        () => {},
      );

      res.status(201).json({
        success: true,
        data: backupRecord,
        message: `Database backup triggered successfully (${(stats.size / 1024 / 1024).toFixed(2)} MB)`,
      });
    } catch (innerError) {
      await fs.default.promises.rm(filePath, { force: true }).catch(() => {});
      throw innerError;
    }
  } catch (error) {
    logger.error("[Backups] Trigger failed:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// Download backup file
router.get("/:id/download", rejectOnServerless, admin, async (req, res) => {
  try {
    const backup = await dbHelpers.findById("backups", req.params.id);
    if (!backup || backup.isActive === false) {
      return res
        .status(404)
        .json({ success: false, message: "Backup not found" });
    }
    if (backup.status === "completed" && backup.fileName) {
      const fs = await import("fs");
      const filePath = resolveBackupFilePath(backup.fileName);
      if (!filePath) {
        logger.warn(
          `[Backups] Download rejected: fileName "${backup.fileName}" contains path components`,
        );
        return res
          .status(400)
          .json({ success: false, message: "Invalid backup file name" });
      }
      if (fs.default.existsSync(filePath)) {
        res.download(filePath, backup.fileName);
        return;
      }
      return res
        .status(404)
        .json({ success: false, message: "Backup file not found on disk" });
    }
    res.status(400).json({
      success: false,
      message: "Backup is not available for download",
    });
  } catch (error) {
    logger.error("Download backup error:", error);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

export default router;
