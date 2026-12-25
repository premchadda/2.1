import express from "express";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import logBuffer from "../../infrastructure/logger/logBuffer.js";
import {
  ingestErrorLog,
  getErrorClusters,
  getErrorSummary,
  resolveCluster,
} from "../../services/core/errorFingerprintService.js";
import { purgeDeadLetterJobs } from "../../services/core/maintenance.js";

const router = express.Router();

router.use(protect);
router.use(admin);

/**
 * GET /api/admin/logs
 * Query buffered logs with pagination and filters
 */
router.get("/", (req, res) => {
  try {
    const { limit = 200, level, search, sinceId } = req.query;
    const logs = logBuffer.getLogs({ limit, level, search, sinceId });
    const stats = logBuffer.getStats();

    res.json({
      success: true,
      count: logs.length,
      stats,
      data: logs,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to retrieve server logs",
      error: sanitizeErrorMessage(error),
    });
  }
});

/**
 * GET /api/admin/logs/stream
 * Server-Sent Events (SSE) live streaming endpoint for real-time console
 */
router.get("/stream", (req, res) => {
  // Set SSE headers
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no"); // Disable proxy buffering (Nginx)

  res.flushHeaders?.();

  const clientId = `${req.user?.id || "admin"}-${Date.now()}`;
  logBuffer.activeSSEClients.add(clientId);

  let closed = false;
  let draining = false;

  const onDrain = () => {
    draining = false;
  };

  let heartbeatInterval;
  let logListener;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    draining = false;
    clearInterval(heartbeatInterval);
    if (logListener) logBuffer.off("log", logListener);
    res.removeListener?.("drain", onDrain);
    logBuffer.activeSSEClients.delete(clientId);
    try {
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch {
      // intentionally empty - response may already be closed
    }
  };

  const writeEvent = (payload) => {
    if (closed || draining || res.writableEnded || res.destroyed) return;
    try {
      const ok = res.write(`data: ${JSON.stringify(payload)}\n\n`);
      if (ok === false) {
        draining = true;
        res.once?.("drain", onDrain);
      }
    } catch {
      cleanup();
    }
  };

  // Send initial connected payload & catch-up buffer (latest 50 logs)
  const initialLogs = logBuffer.getLogs({ limit: 50 });
  writeEvent({
    type: "init",
    message: "Connected to live server terminal stream",
    stats: logBuffer.getStats(),
    logs: initialLogs,
  });

  // Log broadcast listener
  logListener = (logItem) => {
    writeEvent({ type: "log", data: logItem });
  };

  logBuffer.on("log", logListener);

  // 15-second heartbeat ping to prevent connection drops across firewalls / Cloudflare
  heartbeatInterval = setInterval(() => {
    writeEvent({
      type: "ping",
      timestamp: new Date().toISOString(),
      stats: logBuffer.getStats(),
    });
  }, 15000);
  heartbeatInterval.unref?.();

  req.on("close", cleanup);
  req.on("error", cleanup);
});

/**
 * DELETE /api/admin/logs
 * Clear in-memory log buffer
 */
router.delete("/", (req, res) => {
  try {
    logBuffer.clear();
    res.json({
      success: true,
      message: "Server log buffer cleared successfully",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to clear log buffer",
      error: sanitizeErrorMessage(error),
    });
  }
});

/**
 * POST /api/admin/logs/test
 * Generate a test log entry to verify streaming in real-time
 */
router.post("/test", (req, res) => {
  try {
    const {
      level = "info",
      message = "Test live log message from admin console",
    } = req.body;
    const createdLog = logBuffer.push({
      level,
      source: "admin-test",
      message: `[Admin Test] ${message}`,
      meta: { triggeredBy: req.user?.email || "admin", ip: req.ip },
    });

    res.json({
      success: true,
      message: "Test log published successfully",
      data: createdLog,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to push test log",
      error: sanitizeErrorMessage(error),
    });
  }
});

/**
 * GET /api/admin/logs/export
 * Download logs as formatted text or JSON
 */
router.get("/export", (req, res) => {
  try {
    const format = req.query.format === "json" ? "json" : "log";
    const logs = logBuffer.getLogs({ limit: 10000 });

    if (format === "json") {
      res.setHeader("Content-Type", "application/json");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=server-logs-${new Date().toISOString().slice(0, 10)}.json`,
      );
      return res.send(JSON.stringify(logs, null, 2));
    }

    // Format as plain text log file
    const logText = logs
      .map(
        (l) =>
          `[${l.timestamp}] [${l.level.toUpperCase()}] [${l.source}]: ${l.message} ${l.details ? JSON.stringify(l.details) : ""}`,
      )
      .join("\n");

    res.setHeader("Content-Type", "text/plain");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename=server-logs-${new Date().toISOString().slice(0, 10)}.log`,
    );
    res.send(logText);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Failed to export logs",
      error: sanitizeErrorMessage(error),
    });
  }
});

/**
 * POST /api/admin/logs/fingerprint/ingest
 * Ingests an error, computes its fingerprint, and records it in error clusters
 */
router.post("/fingerprint/ingest", (req, res) => {
  try {
    const result = ingestErrorLog(req.body);
    res.json({ success: true, data: result });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * GET /api/admin/logs/fingerprint/clusters
 * Retrieve clustered error occurrences with filters
 */
router.get("/fingerprint/clusters", (req, res) => {
  try {
    const { category, severity, resolved, minOccurrences, limit } = req.query;
    const clusters = getErrorClusters({
      category,
      severity,
      resolved,
      minOccurrences: minOccurrences ? parseInt(minOccurrences, 10) : 1,
      // Clamp the client-provided limit so the whole buffer can't be pulled at once.
      limit: limit ? Math.min(500, Math.max(1, parseInt(limit, 10))) : 50,
    });
    res.json({ success: true, count: clusters.length, data: clusters });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * GET /api/admin/logs/fingerprint/summary
 * Retrieve overall error metrics, spike alerts, and category distributions
 */
router.get("/fingerprint/summary", (req, res) => {
  try {
    const summary = getErrorSummary();
    res.json({ success: true, data: summary });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/admin/logs/fingerprint/:fingerprint/resolve
 * Marks an error cluster as resolved
 */
router.post("/fingerprint/:fingerprint/resolve", (req, res) => {
  try {
    const resolved = resolveCluster(req.params.fingerprint);
    res.json({ success: true, resolved });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

/**
 * POST /api/admin/logs/maintenance/purge-dead-letters
 * Purge dead-letter jobs older than retentionDays
 */
router.post("/maintenance/purge-dead-letters", async (req, res) => {
  try {
    const days = parseInt(req.body?.retentionDays, 10) || 30;
    const removed = await purgeDeadLetterJobs(days);
    res.json({
      success: true,
      count: removed,
      message: `Purged ${removed} dead-letter jobs older than ${days} days`,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
