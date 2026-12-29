import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import Bookmarks from "../pages/dashboard/Bookmarks";
import { apiClient, bookmarksAPI } from "../shared/lib/dataService";

const auth = vi.hoisted(() => ({ user: { id: 33 } }));
vi.mock("../shared/providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../shared/components/MathRenderer", () => ({
  default: ({ text }) => <span>{text}</span>,
}));
vi.mock("../pages/dashboard/components/QuestionDetailModal", () => ({
  default: ({ bookmark, onClose }) => (
    <div role="dialog" aria-label="Question details">
      <span>Opened bookmark {bookmark.id}</span>
      <button onClick={onClose}>Close detail</button>
    </div>
  ),
}));
vi.mock("../shared/lib/dataService", () => ({
  bookmarksAPI: {
    getAll: vi.fn(),
    getCount: vi.fn(),
    remove: vi.fn(),
    update: vi.fn(),
  },
  apiClient: { get: vi.fn() },
}));

const bookmark = (id, subjectId = "1", subjectName = "Math") => ({
  id,
  itemType: "question",
  itemId: id,
  subjectKey: subjectId,
  subjectName,
  item: { questionText: `Fixture question ${id}`, subjectName },
});
const resource = (id) => ({
  id,
  itemId: id,
  itemType: "video",
  title: `Fixture video ${id}`,
  item: { id, title: `Fixture video ${id}`, slug: `video-${id}` },
});
const fixture = (data) => {
  bookmarksAPI.getAll.mockImplementation(async (page, limit, options) => {
    expect(options.signal).toBeInstanceOf(AbortSignal);
    expect(options.signal.aborted).toBe(false);
    expect(options.catalog).toBe(true);
    const types = {};
    const subjects = new Map();
    for (const row of data) {
      types[row.itemType] = (types[row.itemType] || 0) + 1;
      if (row.itemType === "question") {
        const prev = subjects.get(row.subjectKey) || {
          id: row.subjectKey,
          label: row.subjectName,
          count: 0,
        };
        prev.count++;
        subjects.set(row.subjectKey, prev);
      }
    }
    const filtered = data.filter(
      (row) =>
        (!options.itemType ||
          row.itemType === options.itemType ||
          (options.itemType === "other" && row.itemType !== "question")) &&
        (!options.subject || row.subjectKey === options.subject) &&
        (!options.bookmarkId || String(row.id) === options.bookmarkId) &&
        (!options.q ||
          (row.item?.questionText || row.title || "")
            .toLowerCase()
            .includes(options.q.toLowerCase())),
    );
    return {
      total: filtered.length,
      data: filtered.slice((page - 1) * limit, page * limit),
      facets: {
        totalSaved: data.length,
        types,
        subjects: [...subjects.values()].sort((a, b) => b.count - a.count),
      },
    };
  });
};
const provider = (entry = "/bookmarks") => (
  <HelmetProvider>
    <MemoryRouter initialEntries={[entry]}>
      <Bookmarks />
    </MemoryRouter>
  </HelmetProvider>
);
const mountPage = (entry) => render(provider(entry));
const loadMore = () =>
  fireEvent.click(
    screen.getByRole("button", {
      name: /load more (saved items|questions|resources)/i,
    }),
  );

beforeEach(() => {
  auth.user = { id: 33 };
  bookmarksAPI.remove.mockReset().mockResolvedValue({ success: true });
  bookmarksAPI.update.mockReset().mockResolvedValue({ success: true });
  bookmarksAPI.getAll.mockReset();
  fixture(Array.from({ length: 21 }, (_, i) => bookmark(i + 1)));
  bookmarksAPI.getCount.mockReset().mockResolvedValue({ count: 21 });
  apiClient.get.mockReset().mockResolvedValue({ data: { data: [] } });
});

it("keeps the saved overview and loads the next page after returning from reports", async () => {
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(screen.getByRole("button", { name: /my reported doubts/i }));
  await screen.findByText(/no reported questions/i);
  fireEvent.click(screen.getByRole("button", { name: "Back to saved items" }));
  loadMore();
  expect(await screen.findByText("Fixture question 21")).toBeInTheDocument();
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(2);
});

it("retries the catalog with an active signal and never substitutes the unrelated overall count", async () => {
  bookmarksAPI.getAll.mockRejectedValueOnce(
    new Error("First page unavailable"),
  );
  mountPage();
  expect(
    await screen.findByText(/failed to load saved items/i),
  ).toBeInTheDocument();
  bookmarksAPI.getAll.mockResolvedValueOnce({
    data: Array.from({ length: 20 }, (_, i) => bookmark(i + 1)),
  });
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Fixture question 1")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(2);
  expect(bookmarksAPI.getCount).not.toHaveBeenCalled();
});

it("retries reports without reloading or losing the saved overview", async () => {
  apiClient.get.mockRejectedValueOnce(new Error("Reports unavailable"));
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(screen.getByRole("button", { name: /my reported doubts/i }));
  expect(
    await screen.findByText(/failed to fetch reported questions/i),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText(/no reported questions/i)).toBeInTheDocument();
  expect(apiClient.get).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "Back to saved items" }));
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(1);
});

it("shows exact category counts even if their resources are beyond the first mixed page", async () => {
  fixture([
    ...Array.from({ length: 20 }, (_, i) => resource(i + 1)),
    bookmark(21),
  ]);
  mountPage();
  expect(await screen.findByText("Fixture video 1")).toBeInTheDocument();
  const tile = screen.getByRole("button", { name: /saved questions/i });
  expect(within(tile).getByText("1 question")).toBeInTheDocument();
  fireEvent.click(tile);
  expect(await screen.findByText("Fixture question 21")).toBeInTheDocument();
  expect(screen.queryByText("Fixture video 1")).not.toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenLastCalledWith(
    1,
    20,
    expect.objectContaining({ itemType: "question" }),
  );
  expect(bookmarksAPI.getCount).not.toHaveBeenCalled();
});

it("opens an older resource by category instead of paging fifty unrelated items", async () => {
  fixture([
    ...Array.from({ length: 20 }, (_, i) => bookmark(i + 1)),
    resource(21),
  ]);
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(screen.getByRole("button", { name: /other resources/i }));
  expect(await screen.findByText("Fixture video 21")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(2);
  expect(
    screen.getByRole("link", { name: /fixture video 21/i }),
  ).toHaveAttribute("href", "/videos/video-21");
});

it("shows six subjects, expands to all, and selects a question from beyond page one", async () => {
  const data = Array.from({ length: 20 }, (_, i) => bookmark(i + 1));
  fixture([
    ...data,
    ...Array.from({ length: 7 }, (_, i) =>
      bookmark(21 + i, String(i + 2), `Subject ${i + 2}`),
    ),
  ]);
  mountPage("/bookmarks?view=question");
  await screen.findByText("Fixture question 1");
  const grid = screen.getByRole("region", {
    name: "Saved questions by subject",
  });
  expect(
    within(grid).queryByRole("button", { name: /Subject 8/ }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    within(grid).getByRole("button", { name: /view all subjects/i }),
  );
  fireEvent.click(within(grid).getByRole("button", { name: /Subject 8/ }));
  expect(await screen.findByText("Fixture question 27")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenLastCalledWith(
    1,
    20,
    expect.objectContaining({ itemType: "question", subject: "8" }),
  );
});

it("searches across the saved catalog rather than filtering only the loaded page", async () => {
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search saved items" }),
    { target: { value: "Fixture question 21" } },
  );
  expect(await screen.findByText("Fixture question 21")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenLastCalledWith(
    1,
    20,
    expect.objectContaining({ q: "Fixture question 21" }),
  );
});

it("opens an exact owner-scoped older bookmark from a URL when it is not on page one", async () => {
  mountPage("/bookmarks?view=question&question=21");
  expect(await screen.findByText("Opened bookmark 21")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledWith(
    1,
    1,
    expect.objectContaining({
      catalog: true,
      itemType: "question",
      bookmarkId: "21",
    }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Close detail" }));
  expect(
    screen.queryByRole("dialog", { name: "Question details" }),
  ).not.toBeInTheDocument();
});

it("keeps a ten-page window but lets learners navigate beyond item 200 and back", async () => {
  fixture(Array.from({ length: 201 }, (_, i) => bookmark(i + 1)));
  mountPage("/bookmarks?view=question");
  await screen.findByText("Fixture question 1");
  for (let page = 2; page <= 10; page++) {
    loadMore();
    await screen.findByText(`Fixture question ${page * 20}`);
  }
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: /load older saved items/i }),
  );
  expect(await screen.findByText("Fixture question 201")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("button", { name: /previous saved items/i }),
  );
  expect(await screen.findByText("Fixture question 1")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 201")).not.toBeInTheDocument();
  expect(bookmarksAPI.getAll.mock.calls.map(([page]) => page)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1,
  ]);
}, 20000);

it("resets pagination after deletion and ignores an old inflight page", async () => {
  let resolveOldPage;
  bookmarksAPI.getAll.mockImplementationOnce(async () => ({
    total: 22,
    data: Array.from({ length: 20 }, (_, i) => bookmark(i + 1)),
  }));
  bookmarksAPI.getAll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveOldPage = resolve;
      }),
  );
  bookmarksAPI.getAll.mockImplementationOnce(async () => ({
    total: 21,
    data: Array.from({ length: 20 }, (_, i) => bookmark(i + 2)),
  }));
  bookmarksAPI.getAll.mockImplementationOnce(async () => ({
    total: 21,
    data: [bookmark(22)],
  }));
  mountPage("/bookmarks?view=question");
  await screen.findByText("Fixture question 1");
  loadMore();
  await waitFor(() => expect(resolveOldPage).toBeTypeOf("function"));
  fireEvent.click(
    screen.getAllByRole("button", { name: "Remove bookmark" })[0],
  );
  await screen.findByText("Fixture question 21");
  await act(async () =>
    resolveOldPage({ total: 22, data: [bookmark(21), bookmark(22)] }),
  );
  await waitFor(() => expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(3));
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  loadMore();
  expect(await screen.findByText("Fixture question 22")).toBeInTheDocument();
  expect(screen.getAllByText("Fixture question 21")).toHaveLength(1);
});

it("does not retain another learner's saved items on an identity switch", async () => {
  bookmarksAPI.getAll.mockResolvedValueOnce({ total: 1, data: [resource(1)] });
  bookmarksAPI.getAll.mockResolvedValueOnce({ total: 1, data: [resource(2)] });
  const page = mountPage();
  await screen.findByText("Fixture video 1");
  auth.user = { id: 34 };
  page.rerender(provider());
  expect(screen.queryByText("Fixture video 1")).not.toBeInTheDocument();
  expect(await screen.findByText("Fixture video 2")).toBeInTheDocument();
});
