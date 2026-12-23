import { describe, expect, it, vi } from "vitest";
import {
  isChapterTabLoading,
  streamChapterResources,
} from "../study-materials/CurriculumBuilder";

const sources = [
  ["videos", "/videos"],
  ["pdfs", "/pdfs"],
  ["topicTests", "/tests"],
  ["quizzes", "/quizzes"],
];

describe("Curriculum chapter resources", () => {
  it("loads the same four datasets but makes each tab ready independently", async () => {
    vi.useFakeTimers();
    try {
      const delays = {
        "/videos": 25,
        "/pdfs": 60,
        "/tests": 180,
        "/quizzes": 500,
      };
      const request = vi.fn(
        (url) =>
          new Promise((resolve) =>
            setTimeout(() => resolve({ data: { data: [url] } }), delays[url]),
          ),
      );
      const pending = Object.fromEntries(sources.map(([key]) => [key, true]));
      const published = {};
      const started = Date.now();
      const result = streamChapterResources(
        sources,
        request,
        new AbortController().signal,
        (key, rows) => {
          pending[key] = false;
          published[key] = { rows, elapsed: Date.now() - started };
        },
      );
      expect(request.mock.calls.map(([url]) => url)).toEqual(
        sources.map(([, url]) => url),
      );
      await vi.advanceTimersByTimeAsync(25);
      expect(isChapterTabLoading("videos", pending)).toBe(false);
      expect(isChapterTabLoading("notes", pending)).toBe(true);
      expect(isChapterTabLoading("tests", pending)).toBe(true);
      await vi.advanceTimersByTimeAsync(35);
      expect(isChapterTabLoading("pdfs", pending)).toBe(false);
      expect(isChapterTabLoading("notes", pending)).toBe(false);
      await vi.advanceTimersByTimeAsync(440);
      await result;
      expect(isChapterTabLoading("tests", pending)).toBe(false);
      expect(published).toEqual({
        videos: { rows: ["/videos"], elapsed: 25 },
        pdfs: { rows: ["/pdfs"], elapsed: 60 },
        topicTests: { rows: ["/tests"], elapsed: 180 },
        quizzes: { rows: ["/quizzes"], elapsed: 500 },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not publish responses after chapter navigation or close", async () => {
    let finish;
    const controller = new AbortController();
    const publish = vi.fn();
    const result = streamChapterResources(
      [["videos", "/videos"]],
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
      controller.signal,
      publish,
    );
    controller.abort();
    finish({ data: { data: ["old chapter"] } });
    await result;
    expect(publish).not.toHaveBeenCalled();
  });

  it("settles a failed catalog independently without discarding other results", async () => {
    const publish = vi.fn();
    await streamChapterResources(
      sources.slice(0, 2),
      async (url) => {
        if (url === "/videos") throw new Error("Video lookup unavailable");
        return { data: { data: ["PDF"] } };
      },
      new AbortController().signal,
      publish,
    );
    expect(publish).toHaveBeenCalledWith("videos", []);
    expect(publish).toHaveBeenCalledWith("pdfs", ["PDF"]);
  });
});
