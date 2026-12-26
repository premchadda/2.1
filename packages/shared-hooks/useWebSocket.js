import { useEffect, useState, useCallback, useRef } from "react";
import { io } from "socket.io-client";

export const normalizeSocketUrl = (rawUrl) => {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  return rawUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(?:api(?:\/v\d+)?|v\d+\/api)$/i, "")
    .replace(/\/+$/, "");
};

const getSocketUrl = () => {
  try {
    if (typeof import.meta !== "undefined" && import.meta.env?.VITE_SOCKET_URL)
      return normalizeSocketUrl(import.meta.env.VITE_SOCKET_URL);
    if (typeof import.meta !== "undefined" && import.meta.env?.VITE_BACKEND_URL)
      return normalizeSocketUrl(import.meta.env.VITE_BACKEND_URL);
    if (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL)
      return normalizeSocketUrl(import.meta.env.VITE_API_URL);
  } catch {
    // import.meta not available in Node/SSR
  }
  if (typeof process !== "undefined" && process.env?.REACT_APP_SOCKET_URL)
    return normalizeSocketUrl(process.env.REACT_APP_SOCKET_URL);
  if (typeof process !== "undefined" && process.env?.VITE_SOCKET_URL)
    return normalizeSocketUrl(process.env.VITE_SOCKET_URL);
  if (typeof process !== "undefined" && process.env?.VITE_API_URL)
    return normalizeSocketUrl(process.env.VITE_API_URL);
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  // Env-only resolution: no hardcoded host/port here. Empty string signals
  // "unconfigured" — the hook surfaces a CONFIG_ERROR-style console error and
  // skips connecting (callers may still pass options.url / options.socketUrl).
  return "";
};

const SOCKET_URL = getSocketUrl();

// Shared per-URL sockets — prevents React StrictMode duplicate connections
// while ensuring a hook targeting a different URL never tears down sibling consumers.
const socketPool = new Map();

function poolKey(url, token) {
  return token ? `${url}\0${token}` : url;
}

function acquireSocket(url, token) {
  const key = poolKey(url, token);
  let entry = socketPool.get(key);
  if (!entry) {
    const socketOptions = {
      // httpOnly migration: rely on cookie, never read token from storage
      withCredentials: true,
      transports: ["websocket", "polling"],
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    };
    // Back-compat only: if caller explicitly passes token, forward it; otherwise rely on cookie.
    if (token) {
      socketOptions.auth = { token };
    }
    entry = { socket: io(url, socketOptions), consumers: 0, key };
    socketPool.set(key, entry);
  }
  entry.consumers += 1;
  return entry;
}

function releaseSocket(key, socket) {
  const entry = socketPool.get(key);
  if (!entry || entry.socket !== socket) return;
  entry.consumers = Math.max(0, entry.consumers - 1);
  if (entry.consumers === 0) {
    socket.removeAllListeners();
    socket.disconnect();
    socketPool.delete(key);
  }
}

/**
 * DEPRECATION NOTICE (canonical hook, no behavior change):
 * Prefer the app-level socket stack (shared lib websocket client + realtime
 * hooks) for new code — it owns connection lifecycle, room subscriptions, and
 * cache invalidation. This shared hook is kept working as the canonical
 * fallback for lightweight emit/on use cases; do not extend it with new
 * features. No behavior was changed by this notice.
 *
 * WebSocket hook — httpOnly cookie auth via `withCredentials`.
 *
 * SECURITY MIGRATION (httpOnly):
 * Previously this hook read `trstprep_auth_token` from browser storage and
 * injected it as `auth: { token }` on every socket handshake. That pattern
 * is vulnerable to XSS exfiltration. The migration removes ALL storage reads:
 * - No browser storage read here (token is never sourced from storage).
 * - Auth relies exclusively on the httpOnly `accessToken` cookie sent automatically
 *   via `withCredentials: true` and validated by the Socket.IO `protect` middleware.
 * - The optional `token` param is retained only for backwards compat / manual testing;
 *   production callers must omit it. If provided, it is sent as `auth.token` but
 *   never sourced from browser storage inside this module.
 *
 * Shared singleton + ref-count pattern is preserved to avoid duplicate connections
 * under React StrictMode.
 *
 * @param {Object|boolean} options - Either `{ enabled, token }` or a boolean `enabled`
 * @param {boolean} [options.enabled=true] - Whether to establish the connection
 * @param {string|null} [options.token=null] - Deprecated: explicit token (prefer cookie auth; omit in prod)
 * @param {string|null} [options.url=null] - Lazy socket URL override (preferred over frozen module-level SOCKET_URL)
 * @param {string|null} [options.socketUrl=null] - Alias of options.url
 */
export const useWebSocket = (options = {}) => {
  const {
    enabled = true,
    token = null,
    url = null,
    socketUrl = null,
  } = typeof options === "boolean" ? { enabled: options } : options || {};
  // Lazy override: per-hook URL wins, else the frozen module-level SOCKET_URL.
  const effectiveUrl = normalizeSocketUrl(url || socketUrl) || SOCKET_URL;
  const socketRef = useRef(null);
  const pendingListenersRef = useRef([]);
  const [activeSocket, setActiveSocket] = useState(() =>
    effectiveUrl
      ? (socketPool.get(poolKey(effectiveUrl, token))?.socket ?? null)
      : null,
  );

  const [isConnected, setIsConnected] = useState(() =>
    Boolean(
      effectiveUrl &&
      socketPool.get(poolKey(effectiveUrl, token))?.socket?.connected,
    ),
  );

  useEffect(() => {
    if (!enabled) {
      socketRef.current = null;
      setActiveSocket(null);
      setIsConnected(false);
      return undefined;
    }

    if (!effectiveUrl) {
      // CONFIG_ERROR: no socket URL configured (no env + no window origin +
      // no per-hook override). Never fall back to a hardcoded localhost port —
      // surface explicitly and skip connecting.
      if (typeof console !== "undefined" && console.error) {
        console.error(
          "useWebSocket CONFIG_ERROR: socket URL is not configured. " +
            "Set VITE_SOCKET_URL (or VITE_BACKEND_URL / VITE_API_URL) or pass options.url.",
        );
      }
      socketRef.current = null;
      setActiveSocket(null);
      setIsConnected(false);
      return undefined;
    }

    const { socket, key } = acquireSocket(effectiveUrl, token);
    socketRef.current = socket;
    setActiveSocket(socket);
    setIsConnected(Boolean(socket.connected));

    // Flush any listeners registered via on() before the socket effect ran.
    const queued = pendingListenersRef.current.splice(0);
    for (const item of queued) {
      if (!item.cancelled) {
        item.attachedSocket = socket;
        socket.on(item.event, item.callback);
      }
    }

    const handleConnect = () => setIsConnected(true);
    const handleDisconnect = () => setIsConnected(false);
    const handleConnectError = (err) => {
      // Avoid leaking sensitive info; only log message
      if (typeof console !== "undefined" && console.error) {
        console.error("WebSocket Connect Error:", err?.message || "unknown");
      }
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect_error", handleConnectError);

    return () => {
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect_error", handleConnectError);
      releaseSocket(key, socket);
      if (socketRef.current === socket) {
        socketRef.current = null;
        setActiveSocket(null);
      }
      setIsConnected(false);
    };
  }, [enabled, token, effectiveUrl]);

  const emit = useCallback((event, data) => {
    if (socketRef.current) {
      socketRef.current.emit(event, data);
    }
  }, []);

  const on = useCallback((event, callback) => {
    const socket = socketRef.current;
    if (socket) {
      socket.on(event, callback);
      return () => {
        socket.off(event, callback);
      };
    }
    const pending = { event, callback, cancelled: false, attachedSocket: null };
    pendingListenersRef.current.push(pending);
    return () => {
      pending.cancelled = true;
      const idx = pendingListenersRef.current.indexOf(pending);
      if (idx >= 0) pendingListenersRef.current.splice(idx, 1);
      if (pending.attachedSocket) {
        pending.attachedSocket.off(pending.event, pending.callback);
      }
    };
  }, []);

  return {
    isConnected,
    emit,
    on,
    socket: activeSocket,
    socketRef,
  };
};

export default useWebSocket;
