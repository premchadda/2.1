import { useState, useEffect } from "react";
import { useWebSocket } from "./useWebSocket";
import { isLiveLeaderboardSocketReady } from "../lib/websocket";

const REFRESH_BATCH_MS = 250;

/**
 * Subscribe to the canonical session for a leaderboard route (including slug
 * and public-id routes). The socket carries no rankings; HTTP remains the
 * source of truth and anonymizes rows for the current viewer.
 */
export function useLiveTestMonitor(
  testId,
  { enabled, refresh, trackPresence = true },
) {
  const [presence, setPresence] = useState(null);
  const [joinedRoute, setJoinedRoute] = useState(null);
  const { socket, on, emit } = useWebSocket(enabled && Boolean(testId));

  useEffect(() => {
    if (!enabled || !testId || !socket) return undefined;

    setJoinedRoute(null);
    setPresence(null);
    let active = true;
    let generation = 0;
    let sessionId = null;
    let joinedBefore = false;
    let refreshTimer;
    let pendingRefresh = false;
    let refreshing = false;
    const scheduleRefresh = () => {
      pendingRefresh = true;
      if (!active || refreshTimer !== undefined || refreshing) return;
      refreshTimer = setTimeout(async () => {
        refreshTimer = undefined;
        pendingRefresh = false;
        refreshing = true;
        try {
          await refresh();
        } catch {
          // Keep the current standings; HTTP owns its existing error handling.
        } finally {
          refreshing = false;
          if (active && pendingRefresh) scheduleRefresh();
        }
      }, REFRESH_BATCH_MS);
    };

    const join = () => {
      const connectGeneration = ++generation;
      emit("live-tests:join", { testId, scope: "leaderboard" }, (ack) => {
        if (
          !active ||
          connectGeneration !== generation ||
          !ack?.success ||
          ack.scope !== "leaderboard" ||
          !ack.testId
        ) {
          return;
        }
        sessionId = String(ack.testId);
        setJoinedRoute(testId);
        if (trackPresence) {
          setPresence({ route: testId, count: ack.participantCount ?? 0 });
        }
        if (joinedBefore) scheduleRefresh();
        joinedBefore = true;
      });
    };
    const matchesSession = (event) =>
      sessionId !== null && String(event?.testId) === sessionId;

    const offReady = on("live-leaderboard:ready", join);
    const offDisconnect = on("disconnect", () => {
      generation++;
      sessionId = null;
      setJoinedRoute(null);
      if (trackPresence) setPresence(null);
    });
    const offChanged = on("live-leaderboard:changed", (event) => {
      if (matchesSession(event)) scheduleRefresh();
    });
    const offCount = on("live-test:participant_count", (event) => {
      if (trackPresence && matchesSession(event)) {
        setPresence({ route: testId, count: event.count ?? 0 });
      }
    });

    if (isLiveLeaderboardSocketReady(socket)) join();
    return () => {
      active = false;
      clearTimeout(refreshTimer);
      offReady();
      offDisconnect();
      offChanged();
      offCount();
      if (socket.connected)
        emit("live-tests:leave", { testId, scope: "leaderboard" });
    };
  }, [enabled, testId, socket, on, emit, refresh, trackPresence]);

  const participants =
    enabled && presence?.route === testId ? presence.count : 0;
  return {
    participants,
    isLive: participants > 0,
    subscribed: Boolean(enabled && joinedRoute === testId),
  };
}
