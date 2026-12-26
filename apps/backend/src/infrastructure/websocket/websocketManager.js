/**
 * WebSocket/Socket.IO Manager with Proper Authentication and Error Handling
 *
 * FIXED (CRIT-02): Complete implementation with:
 * - Proper authentication validation for all connections
 * - Error handlers for all event listeners
 * - Rate limiting for socket events
 * - Heartbeat/ping-pong for connection health
 * - Proper room management and cleanup
 * - Reconnection handling documentation
 */

import { Server } from "socket.io";
import { runWithRequestIdentity } from "../../../config/database-replicas.js";
import {
  eventBus,
  registerWebSocketTransport,
} from "../events/eventBus.js";
import jwt from "jsonwebtoken";
import { getRedisClient } from "../cache/redisClient.js";
import logger from "../logger/logger.js";
import { authorizeLiveRoom } from "./liveRoomAccess.js";
import { sessionRoomKey } from "./sessionRoom.js";

let io = null;
let redisPubClient = null;
let redisSubClient = null;
let stopParticipantFlush = null;
let unregisterWebSocketTransport = null;
const clusterTransportReady = () =>
  Boolean(io && redisPubClient?.status === "ready" && redisSubClient?.status === "ready");

// Rate limiting configuration for socket events
const SOCKET_RATE_LIMIT = {
  maxEventsPerMinute: 60,
  maxMessagesPerMinute: 30,
};

// Track event frequency per socket
const socketEventCounts = new Map();

const parseCookies = (cookieHeader = "") => {
  if (!cookieHeader) return {};
  return cookieHeader
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .reduce((cookies, entry) => {
      const separatorIndex = entry.indexOf("=");
      if (separatorIndex === -1) return cookies;

      const key = entry.slice(0, separatorIndex).trim();
      try {
        cookies[key] = decodeURIComponent(entry.slice(separatorIndex + 1));
      } catch {
        // A malformed cookie is not an authentication credential.
      }
      return cookies;
    }, {});
};

const resolveSocketToken = (socket) => {
  // Token from httpOnly cookie (preferred — not exposed to JS or logged in URLs)
  const cookies = parseCookies(socket.handshake.headers?.cookie);
  const cookieToken = cookies.token;

  // Auth header on the handshake (sent via socket.auth on the client).
  const authToken = socket.handshake.auth?.token;

  // NOTE: query-token path removed — tokens in URLs are logged by proxies,
  // nginx, and browser history. Rely on httpOnly cookies + auth payload only.
  return cookieToken || authToken || null;
};

const normalizeTestRoom = (testId) => {
  if (testId === undefined || testId === null) return null;
  const normalized = String(testId).trim();
  return normalized ? `test:${normalized}` : null;
};

const SOCKET_LIMIT_LUA = `
  local count = redis.call("INCR", KEYS[1])
  if count == 1 or redis.call("PTTL", KEYS[1]) < 0 then
    redis.call("PEXPIRE", KEYS[1], ARGV[1])
  end
  return count
`;

// Rate limiter middleware for socket events (Redis-backed when available)
const createSocketRateLimiter = (eventName, maxPerMinute) => {
  return async (socketId) => {
    const key = `ws-ratelimit:${socketId}:${eventName}`;
    const windowMs = 60 * 1000;

    const redisClient = getRedisClient();
    if (redisClient && redisClient.status === "ready") {
      try {
        if (typeof redisClient.consumeSocketLimit !== "function") {
          redisClient.defineCommand("consumeSocketLimit", {
            numberOfKeys: 1,
            lua: SOCKET_LIMIT_LUA,
          });
        }
        const count = await redisClient.consumeSocketLimit(key, windowMs);
        return Number(count) <= maxPerMinute;
      } catch {
        // Fall through to in-memory on Redis error
      }
    }

    // In-memory fallback
    const now = Date.now();

    if (!socketEventCounts.has(socketId)) {
      socketEventCounts.set(socketId, {});
    }

    const socketEvents = socketEventCounts.get(socketId);
    if (!socketEvents[eventName]) {
      socketEvents[eventName] = { count: 0, windowStart: now };
    }

    const eventTrack = socketEvents[eventName];

    if (now - eventTrack.windowStart > windowMs) {
      eventTrack.count = 0;
      eventTrack.windowStart = now;
    }

    eventTrack.count++;

    return eventTrack.count <= maxPerMinute;
  };
};

export const initWebSocket = async (server) => {
  const allowedOrigins = [
    process.env.FRONTEND_URL,
    process.env.ADMIN_PANEL_URL,
  ].filter(Boolean);

  // M5: dev-only loopback origins (hardcoded localhost must NOT be trusted in
  // production — a misconfigured NODE_ENV would otherwise allow them).
  if (process.env.NODE_ENV !== "production") {
    allowedOrigins.push(
      "http://localhost:3000",
      "http://localhost:3001",
      "http://localhost:3002",
      "http://localhost:5173",
    );
  }

  const PRIVATE_IP_REGEX =
    /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})$/;

  io = new Server(server, {
    cors: {
      origin: (origin, callback) => {
        if (!origin) {
          return callback(null, true);
        }

        if (allowedOrigins.includes(origin)) {
          return callback(null, true);
        }

        if (process.env.NODE_ENV !== "production") {
          try {
            const url = new URL(origin);
            const hostname = url.hostname;
            if (
              hostname === "localhost" ||
              hostname === "127.0.0.1" ||
              hostname === "0.0.0.0" ||
              hostname === "[::1]" ||
              PRIVATE_IP_REGEX.test(hostname)
            ) {
              return callback(null, true);
            }
          } catch {
            /* ignore */
          }
        }

        logger.warn(`[WebSocket] Blocked origin: ${origin}`);
        callback(new Error("Not allowed by CORS"));
      },
      methods: ["GET", "POST"],
      credentials: true,
    },
    // Heartbeat configuration for connection health monitoring
    pingInterval: 25000, // 25 seconds
    pingTimeout: 20000, // 20 seconds
    maxHttpBufferSize: 1e6, // 1MB max message size
    transports: ["websocket", "polling"],
    perMessageDeflate: false,
  });

  // Attach Redis adapter for multi-instance pub/sub if available
  const redisClient = getRedisClient();
  if (redisClient) {
    try {
      const { createAdapter } = await import("@socket.io/redis-adapter");
      const pubClient = redisClient.duplicate();
      const subClient = redisClient.duplicate();
      redisPubClient = pubClient;
      redisSubClient = subClient;
      pubClient.on("error", (err) =>
        logger.warn("[WebSocket] Redis pubClient error:", err.message),
      );
      subClient.on("error", (err) =>
        logger.warn("[WebSocket] Redis subClient error:", err.message),
      );
      await Promise.all([pubClient.connect(), subClient.connect()]);
      io.adapter(createAdapter(pubClient, subClient));
      logger.info(
        "[WebSocket] Redis adapter attached for multi-instance support",
      );
    } catch (err) {
      logger.warn(
        "[WebSocket] Redis adapter unavailable, using in-memory adapter:",
        err.message,
      );
      redisPubClient?.disconnect();
      redisSubClient?.disconnect();
      redisPubClient = null;
      redisSubClient = null;
    }
  }

  // Authentication middleware — require a valid token. Reject expired/invalid
  // tokens instead of silently downgrading to guest (which would let revoked
  // sessions keep an open socket).
  io.use(async (socket, next) => {
    const token = resolveSocketToken(socket);

    if (!token) {
      // No token at all — reject. Public broadcasts (e.g. series:updated) are
      // handled by the event-bus subscriber, not by guest sockets joining rooms.
      return next(new Error("Authentication required"));
    }

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, {
        algorithms: ["HS256"],
      });
      if (decoded.type && !["session", "web", "phone"].includes(decoded.type)) {
        return next(new Error("Invalid authentication token type"));
      }
      // Fail closed on sessionless tokens (same rule as protect()): without a
      // sessionId there is no server-side session row to revoke, so a stolen
      // token would survive logout/password reset for its full JWT lifetime.
      if (!decoded.sessionId || !Number.isSafeInteger(Number(decoded.id)) || Number(decoded.id) <= 0) {
        return next(new Error("A valid device session is required"));
      }
      // Verify ownership and revocation *before* Socket.IO emits connect.
      // This avoids an authorization gap and the race where early client
      // events arrived while connection handlers were not yet registered.
      const { pool } = await import("../database/postgres-helpers.js");
      const session = await runWithRequestIdentity({ userId: decoded.id }, () =>
        pool.query(
          `SELECT s.id, s.session_id, s.is_active, u.role
           FROM user_sessions s JOIN users u ON u.id = s.user_id
           WHERE (s.session_id = $1 OR s.id = $1) AND s.user_id = $2
             AND NOT COALESCE(s.is_deleted, false)
             AND (s.expires_at IS NULL OR s.expires_at > timezone('UTC', now()))
             AND u.is_active = true AND NOT COALESCE(u.is_deleted, false)
           ORDER BY CASE WHEN s.session_id = $1 THEN 0 ELSE 1 END LIMIT 1`,
          [String(decoded.sessionId), Number(decoded.id)],
        ),
      );
      if (session.rows[0]?.is_active !== true) {
        return next(new Error("Session has been revoked"));
      }
      socket.isAuthenticated = true;
      socket.userId = decoded.id;
      // Database role is current; an old signed admin claim must not grant
      // an admin monitoring room after demotion.
      socket.userRole = session.rows[0].role;
      socket.sessionId = session.rows[0].session_id || String(decoded.sessionId);
      socket.sessionAliases = [socket.sessionId, session.rows[0].id];

      // Attach minimal user info to socket
      socket.user = {
        id: decoded.id,
        role: socket.userRole,
      };

      next();
    } catch {
      // Invalid/expired token — reject the connection rather than silently
      // downgrading to guest (was a security gap: revoked sessions kept sockets).
      return next(new Error("Invalid or expired authentication"));
    }
  });

  // A dirty-room flush is bounded and counts members on ALL Redis adapter
  // replicas, not just the local room map. Never broadcast a known-partial
  // count on adapter failure. Do not run overlapping flushes.
  const serverIO = io;
  const usesRedisAdapter = Boolean(redisPubClient && redisSubClient);
  const localParticipantCount = (room) =>
    serverIO.sockets.adapter.rooms.get(room)?.size || 0;
  // Redis adapter v8's deprecated allSockets() delegates to its local-only
  // base adapter. Use an explicit server-side ACK carrying only each
  // replica's integer count (no socket metadata, tokens or O(N) ID lists).
  const countEvent = "trstprep:participant-count";
  serverIO.on(countEvent, (room, reply) => {
    const allowedRoom = typeof room === "string" &&
      /^(test:|live-leaderboard:)\d+$/.test(room);
    reply?.(allowedRoom ? localParticipantCount(room) : 0);
  });
  const clusterParticipantCount = async (room) => {
    const local = localParticipantCount(room);
    if (!usesRedisAdapter) return local;
    const siblings = await serverIO.serverSideEmitWithAck(countEvent, room);
    if (!siblings.every(n => Number.isSafeInteger(n) && n >= 0)) {
      throw new Error("Invalid remote participant count");
    }
    return local + siblings.reduce((sum, n) => sum + n, 0);
  };
  const dirtyParticipantRooms = new Map();
  let participantFlushTimer = null;
  let flushing = false;
  let closing = false;
  const scheduleFlush = () => {
    if (closing || flushing || participantFlushTimer || !dirtyParticipantRooms.size) return;
    participantFlushTimer = setTimeout(flushParticipantCounts, 1000);
    participantFlushTimer.unref?.();
  };
  const flushParticipantCounts = async () => {
    participantFlushTimer = null;
    if (closing) return;
    flushing = true;
    const batch = [...dirtyParticipantRooms];
    dirtyParticipantRooms.clear();
    try {
      await Promise.all(batch.map(async ([room, meta]) => {
        try {
          const count = await clusterParticipantCount(room);
          // A fresh dirty mark gets its own next flush; emit this snapshot
          // even during a sustained join/leave burst to avoid starvation.
          if (closing) return;
          serverIO.to(room).volatile.emit("live-test:participant_count", {
            testId: meta.testId,
            count,
            isLive: meta.forceLive ? true : count > 0,
          });
        } catch {
          if (!closing && !dirtyParticipantRooms.has(room)) {
            dirtyParticipantRooms.set(room, meta);
          }
        }
      }));
    } finally {
      flushing = false;
      scheduleFlush();
    }
  };
  const scheduleParticipantCount = (room, testId, forceLive = false) => {
    if (!room || closing) return;
    dirtyParticipantRooms.set(room, { testId, forceLive });
    scheduleFlush();
  };
  stopParticipantFlush = () => {
    closing = true;
    clearTimeout(participantFlushTimer);
    dirtyParticipantRooms.clear();
  };
  const joinRateLimiter = createSocketRateLimiter(
    "live-tests:join",
    SOCKET_RATE_LIMIT.maxEventsPerMinute,
  );

  io.on("connection", (socket) => {
    logger.info(`[WebSocket] Connected: ${socket.id} (User: ${socket.userId})`);

    // Auto-join user-specific room if authenticated
    if (socket.isAuthenticated && socket.userId) {
      socket.join(`user:${socket.userId}`);
      for (const alias of new Set(socket.sessionAliases || [socket.sessionId])) {
        const room = sessionRoomKey(socket.userId, alias);
        if (room) socket.join(room);
      }
    }

    // Authentication challenge-response for privileged operations
    socket.on("auth:verify", (data, callback) => {
      if (!socket.isAuthenticated) {
        return callback?.({ success: false, message: "Not authenticated" });
      }
      callback?.({
        success: true,
        userId: socket.userId,
        role: socket.userRole,
        timestamp: new Date().toISOString(),
      });
    });

    // Leaderboard viewers use the same session resolver as the HTTP rankings
    // route. Keep these rooms separate from the legacy test-id event rooms.
    let leaderboardView = null;
    const joinedLiveRooms = new Map();
    const leaveLeaderboardView = async (view) => {
      if (!view?.room) return;
      await socket.leave(view.room);
      scheduleParticipantCount(view.room, view.testId, false);
    };

    // Join live test room - requires authentication
    socket.on("live-tests:join", async (data = {}, acknowledge) => {
      const { testId } = data ?? {};
      let view;
      let previous;
      if (data?.scope === "leaderboard" && socket.isAuthenticated && testId) {
        view = { key: String(testId), room: null };
        previous = leaderboardView;
        leaderboardView = view;
      }

      if (!(await joinRateLimiter(socket.id))) {
        if (view && leaderboardView === view) leaderboardView = previous;
        return acknowledge?.({
          success: false,
          message: "Rate limit exceeded",
        });
      }

      if (!socket.isAuthenticated) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }

      const roomName = normalizeTestRoom(testId);
      if (!roomName) {
        return acknowledge?.({
          success: false,
          message: "Valid testId is required",
        });
      }

      if (data?.scope === "leaderboard") {
        try {
          if (previous?.room) await leaveLeaderboardView(previous);
          if (!view || leaderboardView !== view || socket.disconnected) return;
          const session = await authorizeLiveRoom(testId, socket.userId);
          if (leaderboardView !== view || socket.disconnected) return;
          if (!session?.id) {
            return acknowledge?.({ success: false, message: "Invalid test" });
          }
          if (!session.allowed) {
            return acknowledge?.({
              success: false,
              message: "Not registered for this live test",
            });
          }

          // This room sends only a change signal and the existing viewer count.
          view.testId = session.id;
          view.room = `live-leaderboard:${session.id}`;
          await socket.join(view.room);
          if (leaderboardView !== view || socket.disconnected) {
            // A newer subscription to this same room owns its membership.
            if (leaderboardView?.room !== view.room) {
              await leaveLeaderboardView(view);
            }
            return;
          }
          const participantCount =
            io.sockets.adapter.rooms.get(view.room)?.size || 0;
          acknowledge?.({
            success: true,
            scope: "leaderboard",
            testId: session.id,
            participantCount,
          });
          scheduleParticipantCount(view.room, session.id, false);
        } catch {
          if (leaderboardView === view) {
            acknowledge?.({ success: false, message: "Live test unavailable" });
          }
        }
        return;
      }

      try {
        const session = await authorizeLiveRoom(testId, socket.userId);
        if (socket.disconnected) return;
        if (!session?.id) return acknowledge?.({ success: false, message: "Invalid test" });
        if (!session.allowed) return acknowledge?.({
          success: false, message: "Not registered for this live test",
        });
        const resolvedRoom = normalizeTestRoom(session.id);
        await socket.join(resolvedRoom);
        if (socket.disconnected) return;
        joinedLiveRooms.set(String(testId).trim(), resolvedRoom);
        joinedLiveRooms.set(String(session.id), resolvedRoom);
        const participantCount = io.sockets.adapter.rooms.get(resolvedRoom)?.size || 0;
        scheduleParticipantCount(resolvedRoom, session.id, true);
        acknowledge?.({ success: true, room: resolvedRoom, participantCount });
      } catch {
        acknowledge?.({ success: false, message: "Not registered for this live test" });
      }
    });

    // Leave live test room
    socket.on("live-tests:leave", async (data = {}, acknowledge) => {
      if (!socket.isAuthenticated) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }

      const { testId } = data ?? {};
      const roomName = normalizeTestRoom(testId);
      if (!roomName) {
        return acknowledge?.({
          success: false,
          message: "Valid testId is required",
        });
      }

      if (data.scope === "leaderboard") {
        const view = leaderboardView;
        if (view?.key === String(testId)) {
          leaderboardView = null;
          try {
            await leaveLeaderboardView(view);
          } catch {
            return acknowledge?.({
              success: false,
              message: "Live test unavailable",
            });
          }
        }
        return acknowledge?.({ success: true });
      }

      // Leave the actual authorized membership without repeating a DB lookup:
      // a test may be closed/deleted since the socket joined.
      const resolvedRoom = joinedLiveRooms.get(String(testId).trim()) || roomName;
      if (socket.rooms.has(resolvedRoom)) {
        await socket.leave(resolvedRoom);
        for (const [alias, room] of joinedLiveRooms) {
          if (room === resolvedRoom) joinedLiveRooms.delete(alias);
        }
        scheduleParticipantCount(resolvedRoom, Number(resolvedRoom.slice(5)), false);
      }
      const participantCount = io.sockets.adapter.rooms.get(resolvedRoom)?.size || 0;
      acknowledge?.({ success: true, room: resolvedRoom, participantCount });
    });

    // Subscribe to notifications - requires authentication.
    // Scoped to the caller's own user:{id} room only (auto-joined on connect);
    // the legacy global "notifications" room join is dropped to prevent cross-user fan-out.
    socket.on("notifications:subscribe", (acknowledge) => {
      if (!socket.isAuthenticated) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }

      acknowledge?.({ success: true, room: `user:${socket.userId}` });
    });

    socket.on("notifications:unsubscribe", (acknowledge) => {
      acknowledge?.({ success: true });
    });

    // Study Groups chat room management.
    // Room membership must be authorized: without these checks any socket
    // (even an anonymous one) could join any group's chat room and receive
    // every message broadcast to it.
    socket.on("study-groups:join", async (data = {}, acknowledge) => {
      const groupId = data?.groupId || data?.id;
      if (!groupId) {
        return acknowledge?.({
          success: false,
          message: "Valid groupId is required",
        });
      }
      if (!socket.isAuthenticated || !socket.userId) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }
      const { authorizeStudyGroupRoom } =
        await import("./studyGroupRoomAccess.js");
      // Run under the caller's identity so RLS-scoped membership reads see the
      // same user as the HTTP routes.
      const access = await runWithRequestIdentity(
        { userId: socket.userId },
        () =>
          authorizeStudyGroupRoom({
            groupId,
            userId: socket.userId,
          }),
      );
      if (!access.ok) {
        return acknowledge?.({
          success: false,
          message: access.message,
        });
      }
      const room = `study-group:${groupId}`;
      socket.join(room);
      acknowledge?.({ success: true, room });
    });

    socket.on("study-groups:leave", async (data = {}, acknowledge) => {
      const groupId = data?.groupId || data?.id;
      if (!groupId) {
        return acknowledge?.({
          success: false,
          message: "Valid groupId is required",
        });
      }
      const room = `study-group:${groupId}`;
      socket.leave(room);
      acknowledge?.({ success: true, room });
    });

    // Admin sessions monitoring - requires admin role
    socket.on("admin:sessions:subscribe", (acknowledge) => {
      if (!socket.isAuthenticated) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }
      if (socket.userRole !== "admin") {
        return acknowledge?.({
          success: false,
          message: "Admin privileges required",
        });
      }

      socket.join("admin:sessions");
      acknowledge?.({
        success: true,
        message: "Subscribed to session updates",
      });
    });

    socket.on("admin:sessions:unsubscribe", (acknowledge) => {
      socket.leave("admin:sessions");
      acknowledge?.({ success: true });
    });

    // Admin live-test participant monitoring - requires admin role.
    // Provides an aggregate realtime feed of active test attempts across
    // all tests (emitted by attempt.routes heartbeat / anti-cheat revoke).
    socket.on("admin:live-tests:subscribe", (acknowledge) => {
      if (!socket.isAuthenticated) {
        return acknowledge?.({
          success: false,
          message: "Authentication required",
        });
      }
      if (socket.userRole !== "admin") {
        return acknowledge?.({
          success: false,
          message: "Admin privileges required",
        });
      }

      socket.join("admin:live-tests");
      acknowledge?.({
        success: true,
        message: "Subscribed to live-test monitoring",
      });
    });

    socket.on("admin:live-tests:unsubscribe", (acknowledge) => {
      socket.leave("admin:live-tests");
      acknowledge?.({ success: true });
    });

    // Socket.IO removes all rooms before "disconnect"; snapshot memberships
    // in "disconnecting" so other viewers receive corrected counts.
    socket.on("disconnecting", () => {
      for (const room of socket.rooms) {
        if (room.startsWith("test:") || room.startsWith("live-leaderboard:")) {
          scheduleParticipantCount(room, Number(room.split(":").at(-1)), false);
        }
      }
    });
    socket.on("disconnect", (reason) => {
      logger.info(`[WebSocket] Disconnected: ${socket.id} (Reason: ${reason})`);
      leaderboardView = null;
      joinedLiveRooms.clear();
      socketEventCounts.delete(socket.id);
    });

    // Handle connection errors
    socket.on("error", (error) => {
      logger.error(`[WebSocket] Error for socket ${socket.id}:`, error.message);
    });

    // Socket.IO connect can reach the browser before the asynchronous
    // session check above. Announce readiness only after room handlers exist.
    socket.emit("live-leaderboard:ready");
  });

  // Setup event bus listeners for real-time data push.
  unregisterWebSocketTransport = registerWebSocketTransport(clusterTransportReady);
  setupEventBusListeners();

  logger.info(
    "[WebSocket] Server initialized with authentication and rate limiting",
  );
  return io;
};

const WS_BRIDGE_EVENTS = [
  "test:result_ready",
  "leaderboard:updated",
  "notification:new",
  "series:updated",
  "test_submitted",
];

// Unsubscribe fns for the cross-instance broker bridge (cleared on shutdown).
const wsBridgeUnsubs = [];
// eventBus handlers registered by setupEventBusListeners (cleared on shutdown).
const wsBusHandlers = [];

const setupEventBusListeners = () => {
  if (!io) return;

  const deliveryTarget = (data) =>
    data?.wsDelivery === "local" ? io.local : io;

  // Test result ready - notify specific user
  const onResultReady = (data) => {
    try {
      const resultData = data?.payload || data;
      const userId = resultData?.userId;

      if (!userId) {
        logger.warn("[WebSocket] test:result_ready event missing userId");
        return;
      }

      deliveryTarget(data).to(`user:${userId}`).emit("notification:new", {
        type: "test:result_ready",
        message: "Your test result is ready!",
        timestamp: new Date().toISOString(),
        data: {
          testId: resultData.testId,
          attemptId: resultData.attemptId,
          score: resultData.score,
        },
      });

      deliveryTarget(data).to(`user:${userId}`).emit("test:result_ready", {
        testId: resultData.testId,
        attemptId: resultData.attemptId,
        score: resultData.score,
        summary: resultData.summary,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      logger.error(
        "[WebSocket] Error handling test:result_ready:",
        error.message,
      );
    }
  };
  eventBus.on("test:result_ready", onResultReady);

  // Leaderboard updated - notify test room
  const onLeaderboard = (data) => {
    try {
      const leaderboardData = data?.payload || data;
      const testId = leaderboardData?.testId;

      if (!testId) {
        logger.warn("[WebSocket] leaderboard:updated event missing testId");
        return;
      }

      // Normalize the room the same way join does (numeric ids and slugs
      // converge on one `test:<id>` room) so publishers never emit to a room
      // no socket joined.
      const leaderboardRoom = normalizeTestRoom(testId) || `test:${testId}`;
      deliveryTarget(data).to(leaderboardRoom).emit("leaderboard:updated", {
        testId,
        type: leaderboardData.type || "leaderboard",
        entries: leaderboardData.entries || [],
        updatedAt: leaderboardData.updatedAt || new Date().toISOString(),
      });
    } catch (error) {
      logger.error(
        "[WebSocket] Error handling leaderboard:updated:",
        error.message,
      );
    }
  };
  eventBus.on("leaderboard:updated", onLeaderboard);

  // New notification - send to user
  const onNotification = (data) => {
    try {
      const notificationData = data?.payload || data;
      const userId = notificationData?.userId;

      if (userId) {
        deliveryTarget(data).to(`user:${userId}`).emit("notification:new", {
          ...notificationData,
          deliveredAt: new Date().toISOString(),
        });
      }
    } catch (error) {
      logger.error(
        "[WebSocket] Error handling notification:new:",
        error.message,
      );
    }
  };
  eventBus.on("notification:new", onNotification);

  // Series updated - broadcast to all
  const onSeries = (data) => {
    try {
      deliveryTarget(data).emit("series:updated", {
        ...(data?.payload || data),
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      logger.error("[WebSocket] Error handling series:updated:", error.message);
    }
  };
  eventBus.on("series:updated", onSeries);

  // Test submitted - update leaderboard for live tests
  const onSubmitted = (data) => {
    try {
      const submissionData = data?.payload || data;
      const testId = submissionData.testId;

      if (!testId) return;

      // The publisher (attempt.service.js emitDomainEvent) now sets
      // `source: 'live-tests'` for tests flagged is_live/isLive. The
      // leaderboard refresh is scoped to that signal — and the admin
      // monitor room only receives it for live tests, so a client
      // subscribed to both test:{id} and admin:live-tests does not get
      // duplicate leaderboard events for regular submissions.
      if (submissionData.source === "live-tests") {
        // Normalized room (see join/leave): publishers must emit to the same
        // `test:<id>` room sockets actually joined.
        const liveRoom = normalizeTestRoom(testId) || `test:${testId}`;
        deliveryTarget(data).to([liveRoom, "admin:live-tests"]).emit("leaderboard:updated", {
          testId,
          type: "live-test",
          updatedAt: new Date().toISOString(),
          participantCount: submissionData.participantCount || 0,
        });
      }

      const submittedRoom = normalizeTestRoom(testId) || `test:${testId}`;
      // Union room delivery ensures a socket subscribed to both receives
      // one (not two) attempt-submitted events.
      deliveryTarget(data).to([submittedRoom, "admin:live-tests"]).emit("live-test:attempt_submitted", {
        testId,
        submittedAt: new Date().toISOString(),
      });
    } catch (error) {
      logger.error("[WebSocket] Error handling test_submitted:", error.message);
    }
  };
  eventBus.on("test_submitted", onSubmitted);
  // Track for shutdown removal (prevents listener leaks across re-init).
  wsBusHandlers.push(
    ["test:result_ready", onResultReady],
    ["leaderboard:updated", onLeaderboard],
    ["notification:new", onNotification],
    ["series:updated", onSeries],
    ["test_submitted", onSubmitted],
  );

  logger.info("[WebSocket] Event bus listeners configured");

  // Cross-instance bridge: events emitted on a sibling replica arrive via
  // Redis pub/sub (messageBroker.publishRemote). Re-emit them on the local
  // bus so the handlers above run here too. The broker skips the publisher's
  // own loopback via publisherId, and the publishing node already emitted
  // locally — so no event is ever delivered twice.
  import("../events/messageBroker.js")
    .then(({ messageBroker }) => {
      for (const evt of WS_BRIDGE_EVENTS) {
        try {
          const maybeUnsub = messageBroker.subscribe(evt, (payload, transport) => {
            // If the publishing node already used the healthy Redis adapter,
            // our local clients receive that same packet directly. The broker
            // bridge is only a fallback for an adapter-degraded replica.
            if (transport?.adapterFanout && clusterTransportReady()) return;
            // No adapter broadcast on a broker bridge: it has already crossed
            // the process boundary and every sibling gets its own local copy.
            eventBus.emit(evt, { payload, wsDelivery: "local" });
          });
          if (typeof maybeUnsub === "function") wsBridgeUnsubs.push(maybeUnsub);
        } catch {
          /* broker subscribe failed for this event */
        }
      }
    })
    .catch(() => {
      /* broker unavailable — local-only realtime mode */
    });
};

/**
 * Whether the Socket.IO server is up. Prefer this over getIO() for
 * health checks — getIO() returns a silent no-op when down (compat), which
 * hides outages from callers that assume delivery.
 */
export const isWebSocketReady = () => Boolean(io);

let wsDownWarned = false;

/**
 * Get the Socket.IO instance
 * Returns a no-op emitter if not initialized (for testing).
 * NOTE: the no-op hides outages — new code should check isWebSocketReady()
 * or use broadcastToRoom()/notifyUser() (boolean result + warn on drop).
 */
export const getIO = () => {
  if (!io) {
    if (!wsDownWarned) {
      wsDownWarned = true;
      logger.warn(
        "[WebSocket] getIO() called before init — emits are being dropped",
      );
    }
    return {
      emit: () => {},
      to: () => ({ emit: () => {} }),
      in: () => ({ emit: () => {} }),
      sockets: { connected: {} },
      serverSideEmit: () => {},
    };
  }

  return io;
};

/**
 * Broadcast to room with error handling.
 * @returns {boolean} true when emitted, false when dropped (WS down).
 */
export const broadcastToRoom = (room, event, data) => {
  try {
    if (!io) {
      logger.warn(
        `[WebSocket] broadcast to room ${room} dropped — server not initialized`,
      );
      return false;
    }
    const ioInstance = getIO();
    ioInstance.to(room).emit(event, {
      ...data,
      timestamp: new Date().toISOString(),
    });
    return true;
  } catch (error) {
    logger.error(
      `[WebSocket] Error broadcasting to room ${room}:`,
      error.message,
    );
    return false;
  }
};

/**
 * Notify user with error handling.
 * @returns {boolean} true when emitted, false when dropped (WS down).
 */
export const notifyUser = (userId, event, data) => {
  try {
    if (!userId) {
      logger.warn("[WebSocket] notifyUser called without userId");
      return false;
    }
    if (!io) {
      logger.warn(
        `[WebSocket] notify user ${userId} dropped — server not initialized`,
      );
      return false;
    }
    const ioInstance = getIO();
    ioInstance.to(`user:${userId}`).emit(event, {
      ...data,
      timestamp: new Date().toISOString(),
    });
    return true;
  } catch (error) {
    logger.error(`[WebSocket] Error notifying user ${userId}:`, error.message);
    return false;
  }
};

/**
 * Clean up Redis adapter connections on shutdown.
 */
export const closeWebSocket = async () => {
  try {
    // Remove eventBus listeners first so no new emits fire during teardown.
    for (const [evt, handler] of wsBusHandlers.splice(0)) {
      try {
        eventBus.off?.(evt, handler);
      } catch {
        try {
          eventBus.removeListener?.(evt, handler);
        } catch {
          /* ignore */
        }
      }
    }
    // Unsubscribe the cross-instance broker bridge before quitting Redis.
    for (const unsub of wsBridgeUnsubs.splice(0)) {
      try {
        await unsub?.();
      } catch {
        /* ignore */
      }
    }
    unregisterWebSocketTransport?.();
    unregisterWebSocketTransport = null;
    stopParticipantFlush?.();
    stopParticipantFlush = null;
    if (io) {
      const closing = io;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, 5000);
        const done = () => { clearTimeout(timer); resolve(); };
        try {
          closing.close(done);
        } catch {
          done();
        }
      });
      io = null;
    }
    if (redisPubClient) {
      await redisPubClient.quit().catch(() => {});
      redisPubClient = null;
    }
    if (redisSubClient) {
      await redisSubClient.quit().catch(() => {});
      redisSubClient = null;
    }
    socketEventCounts.clear();
  } catch (err) {
    logger.warn("[WebSocket] Cleanup error:", err.message);
  }
};
