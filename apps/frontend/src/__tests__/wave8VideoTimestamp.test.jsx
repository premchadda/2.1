import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import NativePlayer from "../shared/components/common/VideoPlayer/NativePlayer.jsx";
import VideoPlayer from "../shared/components/common/VideoPlayer.jsx";
import * as embedResolver from "../shared/components/common/VideoPlayer/EmbedResolver.js";
const { getEmbedInfo } = embedResolver;
import {
  readVideoTimestamp,
  nativeTimestampTarget,
} from "../shared/components/common/VideoPlayer/videoTimestamp.js";
import telemetry from "../shared/lib/telemetry/videoTelemetry.js";
import { getAccountStorageKey } from "../shared/lib/accountStorage.js";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/apiClient", () => ({
  apiClient: { post: vi.fn(async () => ({})) },
  getErrorStatus: () => null,
}));
vi.mock("../shared/lib/apiBase", () => ({ API_BASE_URL: "" }));

describe("verified video timestamp entry", () => {
  beforeEach(() => {
    telemetry.endSession();
    localStorage.clear();
    vi.spyOn(navigator, "sendBeacon").mockReturnValue(true);
  });
  afterEach(() => {
    telemetry.endSession();
    vi.restoreAllMocks();
  });
  it("parses exact bounded timestamps and constructs known providers without fake support", () => {
    expect(readVideoTimestamp("?t=62")).toBe(62);
    expect(readVideoTimestamp("?t=0")).toBe(0);
    expect(readVideoTimestamp("?t=62&t=63")).toBeNull();
    expect(readVideoTimestamp("?t=-1")).toBeNull();
    expect(readVideoTimestamp("?t=NaN")).toBeNull();
    expect(nativeTimestampTarget(20, 10)).toBe(10);
    expect(nativeTimestampTarget(20, Infinity)).toBeNull();
    expect(getEmbedInfo("https://youtu.be/abc123XYZ78", 62).embedUrl).toContain(
      "start=62",
    );
    expect(getEmbedInfo("https://vimeo.com/1234", 62).embedUrl).toContain(
      "#t=62s",
    );
    expect(
      getEmbedInfo("https://drive.google.com/file/d/abc/view", 62)
        .timestampSupported,
    ).toBe(false);
  });
  it("does not start telemetry for a seek or unsupported embed", () => {
    const { container, unmount } = render(
      <NativePlayer
        videoData={{ id: "v1", url: "/fixture.webm" }}
        user={null}
        startAt={3}
      />,
    );
    const video = container.querySelector("video");
    Object.defineProperty(video, "duration", { configurable: true, value: 5 });
    fireEvent.loadedMetadata(video);
    fireEvent.seeked(video);
    expect(video.currentTime).toBe(3);
    expect(telemetry.currentSession).toBeNull();
    expect(
      localStorage.getItem(getAccountStorageKey("video_progress_v1", null)),
    ).toBeNull();
    unmount();
    // Keep the embedding component real while isolating the frame from external network.
    vi.spyOn(embedResolver, "getEmbedInfo").mockReturnValue({
      type: "gdrive",
      embedUrl: "about:blank",
      timestampSupported: false,
    });
    render(
      <VideoPlayer
        isOpen
        inline
        startAt={62}
        videoData={{ id: "drive", url: "/fixture-drive" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "cannot open at a timestamp",
    );
    expect(telemetry.currentSession).toBeNull();
  });
  it("keeps a linked seek near the end separate from watched time and completion", () => {
    const key = getAccountStorageKey("video_progress_v1", { id: "A" });
    localStorage.setItem(
      key,
      JSON.stringify({
        lastTimestamp: 10,
        percentage: 10,
        totalTimeSpent: 10,
        completed: false,
      }),
    );
    telemetry.startSession({
      videoId: "v1",
      duration: 100,
      userId: "A",
      initialOffset: 95,
      watchBasedProgress: true,
      deferInitialProgress: true,
    });
    expect(JSON.parse(localStorage.getItem(key)).lastTimestamp).toBe(10);
    telemetry.currentSession.totalWatchSeconds = 1;
    telemetry.persistLocalProgress(true);
    const record = JSON.parse(localStorage.getItem(key));
    expect(record).toMatchObject({
      lastTimestamp: 95,
      totalTimeSpent: 11,
      percentage: 10,
      completed: false,
    });
  });
});
