/**
 * Video Telemetry & Engagement Tracker for Trstprep
 * Captures play, pause, resume, seek, rate changes, heartbeat, and watch duration.
 */

import { apiClient } from "../apiClient";
import { API_BASE_URL } from "../apiBase";
import { getErrorStatus } from "../apiClient.js";
import { getAccountStorageKey } from "../accountStorage";

// Resolve an absolute beacon URL from the apiClient baseURL. sendBeacon can
// only run on pagehide/unload where the axios instance (and its baseURL) may
// be unavailable, so derive the absolute URL up front. NOTE (CSRF): beacons
// cannot set custom headers (no X-CSRF-Token); the backend must accept the
// cookie-session beacon path without CSRF or the beacon will be rejected.
const resolveBeaconUrl = (videoId) => {
  const path = `/api/videos/${videoId}/activity`;
  const base = (apiClient?.defaults?.baseURL || API_BASE_URL || "").replace(
    /\/+$/,
    "",
  );
  if (!base) return path;
  if (typeof window !== "undefined" && base.startsWith("/")) {
    return `${window.location.origin}${base}${path}`;
  }
  return `${base}${path}`;
};

class VideoTelemetry {
  constructor() {
    this.currentSession = null;
    this.heartbeatTimer = null;
    this.batchQueue = [];
  }

  /**
   * Start a video telemetry session
   */
  startSession({
    videoId,
    duration,
    initialOffset = 0,
    videoTitle = "",
    userId = null,
    deferInitialProgress = false,
    watchBasedProgress = false,
  }) {
    this.endSession(); // Clean up any active session

    let previousProgress = {};
    if (watchBasedProgress) {
      try {
        previousProgress =
          JSON.parse(
            localStorage.getItem(
              getAccountStorageKey(
                `video_progress_${videoId}`,
                userId == null ? null : { id: userId },
              ),
            ) || "{}",
          ) || {};
      } catch {}
    }
    this.currentSession = {
      watchBasedProgress,
      previousProgress,
      sessionId: `vses_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      videoId,
      videoTitle,
      userId,
      duration: duration || 0,
      currentSecond: initialOffset,
      lastTimestamp: initialOffset,
      totalWatchSeconds: 0,
      batchSequence: 0,
      segmentWatchSeconds: 0,
      playbackSpeed: 1,
      isPlaying: false,
      startedAt: Date.now(),
      lastPlayTime: null,
      events: [],
    };

    this.logEvent("VIDEO_INIT", { initialOffset, duration });

    // Heartbeat every 8 seconds
    this.heartbeatTimer = setInterval(() => {
      this.tickHeartbeat();
    }, 8000);

    // Save initial progress to localStorage
    if (!deferInitialProgress) this.persistLocalProgress();
  }

  /**
   * Log an event
   */
  logEvent(type, metadata = {}) {
    if (!this.currentSession) return;

    const event = {
      type,
      sessionId: this.currentSession.sessionId,
      videoId: this.currentSession.videoId,
      timestamp: Date.now(),
      currentSecond: Math.round(this.currentSession.currentSecond || 0),
      playbackSpeed: this.currentSession.playbackSpeed,
      metadata,
    };

    this.currentSession.events.push(event);
    this.batchQueue.push(event);

    // If critical event, flush immediately
    if (["VIDEO_COMPLETE", "VIDEO_PAUSE", "VIDEO_SEEK"].includes(type)) {
      this.flushEvents();
    }
  }

  /**
   * Called when user presses Play or resumes playback
   */
  trackPlay(currentSecond) {
    if (!this.currentSession) return;
    this.currentSession.isPlaying = true;
    this.currentSession.currentSecond = currentSecond;
    this.currentSession.lastPlayTime = Date.now();

    this.logEvent("VIDEO_PLAY", {
      fromSecond: Math.round(currentSecond),
    });
  }

  /**
   * Called when user pauses
   */
  trackPause(currentSecond) {
    if (!this.currentSession) return;
    this.accumulateWatchTime();
    this.currentSession.isPlaying = false;
    this.currentSession.currentSecond = currentSecond;

    this.logEvent("VIDEO_PAUSE", {
      atSecond: Math.round(currentSecond),
      segmentWatchSeconds: this.currentSession.segmentWatchSeconds,
      totalWatchSeconds: this.currentSession.totalWatchSeconds,
    });

    this.currentSession.segmentWatchSeconds = 0;
    this.persistLocalProgress();
  }

  /**
   * Called when user seeks or scrubs
   */
  trackSeek(fromSecond, toSecond) {
    if (!this.currentSession) return;
    this.accumulateWatchTime();
    const delta = toSecond - fromSecond;

    this.logEvent("VIDEO_SEEK", {
      fromSecond: Math.round(fromSecond),
      toSecond: Math.round(toSecond),
      deltaSeconds: Math.round(delta),
      seekType: delta > 0 ? "FORWARD" : "BACKWARD",
    });

    this.currentSession.currentSecond = toSecond;
    this.persistLocalProgress();
  }

  /**
   * Called when user changes playback speed
   */
  trackRateChange(newRate, currentSecond) {
    if (!this.currentSession) return;
    this.accumulateWatchTime();
    const prevRate = this.currentSession.playbackSpeed;
    this.currentSession.playbackSpeed = newRate;

    this.logEvent("VIDEO_RATE_CHANGE", {
      previousSpeed: prevRate,
      newSpeed: newRate,
      atSecond: Math.round(currentSecond),
    });
  }

  /**
   * Called on timeupdate / progress tick
   */
  trackTimeUpdate(currentSecond, duration) {
    if (!this.currentSession) return;
    this.currentSession.currentSecond = currentSecond;
    if (duration && !this.currentSession.duration) {
      this.currentSession.duration = duration;
    }
  }

  /**
   * Called when video finishes
   */
  trackComplete() {
    if (!this.currentSession) return;
    this.accumulateWatchTime();
    this.currentSession.isPlaying = false;

    this.logEvent("VIDEO_COMPLETE", {
      totalWatchSeconds: this.currentSession.totalWatchSeconds,
      duration: this.currentSession.duration,
    });

    this.persistLocalProgress(true);
    this.flushEvents();
  }

  /**
   * Internal accumulator for real elapsed watch seconds
   */
  accumulateWatchTime() {
    if (
      !this.currentSession ||
      !this.currentSession.isPlaying ||
      !this.currentSession.lastPlayTime
    )
      return;
    const now = Date.now();
    const elapsedSeconds = Math.max(
      0,
      (now - this.currentSession.lastPlayTime) / 1000,
    );
    this.currentSession.totalWatchSeconds += elapsedSeconds;
    this.currentSession.segmentWatchSeconds += elapsedSeconds;
    this.currentSession.lastPlayTime = now;
  }

  /**
   * Periodic heartbeat
   */
  tickHeartbeat() {
    if (!this.currentSession || !this.currentSession.isPlaying) return;
    this.accumulateWatchTime();

    this.logEvent("VIDEO_HEARTBEAT", {
      currentSecond: Math.round(this.currentSession.currentSecond),
      totalWatchSeconds: Math.round(this.currentSession.totalWatchSeconds),
      speed: this.currentSession.playbackSpeed,
    });

    this.persistLocalProgress();
    this.flushEvents();
  }

  /**
   * Persist progress to localStorage for instantaneous offline sync & resume
   */
  persistLocalProgress(completed = false) {
    if (!this.currentSession?.videoId) return;
    const videoId = this.currentSession.videoId;
    const duration = this.currentSession.duration || 1;
    const lastTimestamp = Math.round(this.currentSession.currentSecond || 0);
    const watched = Math.round(this.currentSession.totalWatchSeconds || 0);
    const previous = this.currentSession.previousProgress || {};
    const priorTime = Number.isFinite(Number(previous.totalTimeSpent))
      ? Math.max(0, Number(previous.totalTimeSpent))
      : 0;
    const priorPercentage = Number.isFinite(Number(previous.percentage))
      ? Math.max(0, Math.min(100, Number(previous.percentage)))
      : 0;
    // A linked seek advances the playback position, not watched duration.
    // Preserve old progress and use actual elapsed play time for this session,
    // rather than marking a learner complete just by opening near the end.
    const watchBased = this.currentSession.watchBasedProgress;
    const percentage = watchBased
      ? Math.max(
          priorPercentage,
          Math.min(100, Math.round((watched / duration) * 100)),
        )
      : Math.min(100, Math.round((lastTimestamp / duration) * 100));
    const record = {
      videoId,
      lastTimestamp,
      totalTimeSpent: watchBased ? priorTime + watched : watched,
      percentage,
      completed: watchBased
        ? Boolean(
            previous.completed || (completed && watched >= duration * 0.9),
          )
        : completed || percentage >= 90,
      updatedAt: Date.now(),
    };

    try {
      const accountKey = this.currentSession?.userId
        ? { id: this.currentSession.userId }
        : null;
      localStorage.setItem(
        getAccountStorageKey(`video_progress_${videoId}`, accountKey),
        JSON.stringify(record),
      );

      // Also update master list of watched videos
      const masterKey = getAccountStorageKey(
        "trstprep_user_video_progress_map",
        accountKey,
      );
      const raw = localStorage.getItem(masterKey);
      const map = raw ? JSON.parse(raw) : {};
      map[videoId] = record;
      localStorage.setItem(masterKey, JSON.stringify(map));
    } catch {}
  }

  /**
   * Flush batch of events to backend API
   */
  async flushEvents() {
    const session = this.currentSession;
    if (this.batchQueue.length === 0 || !session?.videoId) return;
    // Guest progress is written to this browser only.
    if (!session.userId) {
      this.batchQueue = [];
      return;
    }
    const eventsToFlush = this.batchQueue;
    this.batchQueue = [];

    try {
      await apiClient.post(`/api/videos/${session.videoId}/activity`, {
        sessionId: session.sessionId,
        expectedUserId: session.userId,
        batchSequence: ++session.batchSequence,
        events: eventsToFlush,
        lastTimestamp: Math.round(session.currentSecond || 0),
        totalTimeSpent: Math.round(session.totalWatchSeconds || 0),
      });
    } catch (err) {
      // 5xx-only retry: requeue on server/network failures, drop 4xx
      // (validation/auth) failures — retrying those can never succeed and
      // grows the queue unboundedly.
      const status = getErrorStatus(err);
      const retryable = status == null || status >= 500;
      if (retryable && this.currentSession === session) {
        // Put events back in queue if network/server failed
        this.batchQueue = [...eventsToFlush, ...this.batchQueue];
      }
    }
  }

  /**
   * End session and send final beacon
   */
  endSession() {
    if (!this.currentSession) return;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    this.accumulateWatchTime();
    this.persistLocalProgress();

    // Final flush via sendBeacon or API
    if (
      this.currentSession.userId &&
      this.batchQueue.length > 0 &&
      typeof navigator !== "undefined" &&
      navigator.sendBeacon
    ) {
      try {
        const payload = JSON.stringify({
          sessionId: this.currentSession.sessionId,
          expectedUserId: this.currentSession.userId,
          batchSequence: ++this.currentSession.batchSequence,
          events: this.batchQueue,
          lastTimestamp: Math.round(this.currentSession.currentSecond || 0),
          totalTimeSpent: Math.round(
            this.currentSession.totalWatchSeconds || 0,
          ),
        });
        const blob = new Blob([payload], { type: "application/json" });
        navigator.sendBeacon(
          resolveBeaconUrl(this.currentSession.videoId),
          blob,
        );
      } catch {}
    } else {
      this.flushEvents();
    }

    this.batchQueue = [];
    this.currentSession = null;
  }
}

export default new VideoTelemetry();
