import { randomUUID } from "node:crypto";
import logBuffer from "./logBuffer.js";

const MAX_CATCH_UP = 1000;
// The EventEmitter calls all live clients synchronously for one log item.
// Cache only that most recent frame rather than retaining a second copy of
// all 10k buffered logs.
let lastEncodedItem;
let lastEncodedFrame;
const encode = (payload) => `data: ${JSON.stringify(payload)}\n\n`;

function logFrame(item) {
  if (lastEncodedItem !== item) {
    lastEncodedItem = item;
    lastEncodedFrame = encode({ type: "log", data: item });
  }
  return lastEncodedFrame;
}

/** Stream bounded redacted history and live logs; caller owns authorization. */
export function attachLogStream(req, res, buffer = logBuffer) {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const clientId = randomUUID();
  buffer.activeSSEClients.add(clientId);
  let closed = false;
  let draining = false;
  let lastSentId = 0;
  const refs = { heartbeat: null, listener: null };

  function cleanup() {
    if (closed) return;
    closed = true;
    clearInterval(refs.heartbeat);
    if (refs.listener) buffer.off("log", refs.listener);
    res.off?.("drain", onDrain);
    res.off?.("close", cleanup);
    req.off?.("close", cleanup);
    req.off?.("error", cleanup);
    buffer.activeSSEClients.delete(clientId);
    try {
      if (!res.writableEnded && !res.destroyed) res.end();
    } catch {
      /* transport already closed */
    }
  }

  // A false return from Node's write still accepted the frame into its
  // bounded writable buffer. Record this ID, then wait for drain.
  function write(frame) {
    if (closed || draining || res.writableEnded || res.destroyed) return false;
    try {
      if (!res.write(frame)) {
        draining = true;
        res.once("drain", onDrain);
      }
      return true;
    } catch {
      cleanup();
      return false;
    }
  }

  function sendLog(item) {
    if (item.id <= lastSentId) return;
    if (write(logFrame(item))) lastSentId = item.id;
  }

  function onDrain() {
    draining = false;
    if (closed) return;
    // No per-client unbounded queue. Replay from the existing bounded ring
    // buffer and report a gap if it has aged out or exceeded catch-up cap.
    const missing = buffer.getLogs({
      sinceId: lastSentId,
      limit: MAX_CATCH_UP,
    });
    if (missing.length && missing[0].id > lastSentId + 1) {
      const skipped = missing[0].id - lastSentId - 1;
      if (write(encode({ type: "gap", skipped }))) {
        lastSentId = missing[0].id - 1;
      }
    }
    for (const item of missing) {
      if (closed || draining) break;
      sendLog(item);
    }
  }

  req.on("close", cleanup);
  req.on("error", cleanup);
  res.on("close", cleanup);
  const initial = buffer.getLogs({ limit: 50 });
  // sequenceId also covers a currently empty/cleared ring.
  lastSentId = initial.at(-1)?.id ?? buffer.sequenceId;
  if (
    !write(
      encode({
        type: "init",
        message: "Connected to live server terminal stream",
        stats: buffer.getStats(),
        logs: initial,
      }),
    )
  )
    return cleanup();

  refs.listener = (item) => {
    if (!draining) sendLog(item);
  };
  buffer.on("log", refs.listener);
  refs.heartbeat = setInterval(() => {
    write(
      encode({
        type: "ping",
        timestamp: new Date().toISOString(),
        stats: buffer.getStats(),
      }),
    );
  }, 15000);
  refs.heartbeat.unref?.();
}
