import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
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
  default: () => null,
}));
vi.mock("../shared/lib/dataService", () => ({
  bookmarksAPI: { getAll: vi.fn(), getCount: vi.fn(), remove: vi.fn() },
  apiClient: { get: vi.fn() },
}));

const bookmark = (id) => ({
  id,
  itemType: "question",
  itemId: id,
  item: { questionText: `Fixture question ${id}` },
});

const mountPage = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <Bookmarks />
      </MemoryRouter>
    </HelmetProvider>,
  );

beforeEach(() => {
  auth.user = { id: 33 };
  bookmarksAPI.remove.mockReset().mockResolvedValue({ success: true });
  bookmarksAPI.getAll
    .mockReset()
    .mockImplementation(async (page, _limit, { signal }) => {
      if (!(signal instanceof AbortSignal) || signal.aborted)
        throw new Error("Invalid active request signal");
      return {
        total: 21,
        data:
          page === 1
            ? Array.from({ length: 20 }, (_, i) => bookmark(i + 1))
            : [bookmark(21)],
      };
    });
  bookmarksAPI.getCount.mockReset().mockResolvedValue({ count: 21 });
  apiClient.get.mockReset().mockResolvedValue({ data: { data: [] } });
});

it("loads another page after returning from the reported tab", async () => {
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(screen.getByRole("button", { name: /my reported doubts/i }));
  fireEvent.click(screen.getByRole("button", { name: /saved questions/i }));
  fireEvent.click(
    await screen.findByRole("button", { name: /load more questions/i }),
  );
  expect(await screen.findByText("Fixture question 21")).toBeInTheDocument();
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
});

it("retries a saved-question load with an active abort signal and tolerates count failure", async () => {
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
  bookmarksAPI.getCount.mockRejectedValueOnce(new Error("Count unavailable"));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Fixture question 1")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(2);
});

it("retries reports without reloading or losing the saved questions", async () => {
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
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: /saved questions/i }));
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
});

it("uses the enriched total without requesting the count endpoint", async () => {
  mountPage();
  await screen.findByText("Fixture question 1");
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(1);
  expect(bookmarksAPI.getCount).not.toHaveBeenCalled();
});

const resource = (id) => ({
  id,
  itemId: id,
  itemType: "video",
  title: `Fixture video ${id}`,
  item: { subject: "Math" },
});

it("can reach older questions even when the first mixed page contains no questions", async () => {
  bookmarksAPI.getAll.mockImplementation(async (page) => ({
    total: 21,
    data:
      page === 1
        ? Array.from({ length: 20 }, (_, i) => resource(i + 1))
        : [bookmark(21)],
  }));
  mountPage();
  await screen.findByText(/no questions in these saved items/i);
  fireEvent.click(
    await screen.findByRole("button", { name: /load more questions/i }),
  );
  expect(await screen.findByText("Fixture question 21")).toBeInTheDocument();
});

it("paginates other resources when the first page contains only questions", async () => {
  bookmarksAPI.getAll.mockImplementation(async (page) => ({
    total: 21,
    data:
      page === 1
        ? Array.from({ length: 20 }, (_, i) => bookmark(i + 1))
        : [resource(21)],
  }));
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(screen.getByRole("button", { name: /other resources/i }));
  expect(
    screen.getByText(/no resources in these saved items/i),
  ).toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: /load more resources/i }),
  );
  expect(await screen.findByText("Fixture video 21")).toBeInTheDocument();
  expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(2);
});

it("keeps a ten-page window but lets learners navigate beyond item 200 and back", async () => {
  bookmarksAPI.getAll.mockImplementation(async (page) => ({
    total: 201,
    data:
      page < 11
        ? Array.from({ length: 20 }, (_, i) =>
            bookmark((page - 1) * 20 + i + 1),
          )
        : [bookmark(201)],
  }));
  mountPage();
  await screen.findByText("Fixture question 1");
  for (let page = 2; page <= 10; page++) {
    fireEvent.click(
      await screen.findByRole("button", { name: /load more questions/i }),
    );
    await screen.findByText(`Fixture question ${page * 20}`);
  }
  expect(screen.getByText("Fixture question 1")).toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: /load older saved items/i }),
  );
  expect(await screen.findByText("Fixture question 201")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: /previous saved items/i }),
  );
  expect(await screen.findByText("Fixture question 1")).toBeInTheDocument();
  expect(screen.queryByText("Fixture question 201")).not.toBeInTheDocument();
  expect(bookmarksAPI.getAll.mock.calls.map(([page]) => page)).toEqual([
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 1,
  ]);
}, 20000);

it("resets the offset after deletion and ignores an older in-flight page", async () => {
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
  mountPage();
  await screen.findByText("Fixture question 1");
  fireEvent.click(
    await screen.findByRole("button", { name: /load more questions/i }),
  );
  await waitFor(() => expect(resolveOldPage).toBeTypeOf("function"));
  fireEvent.click(
    screen.getAllByRole("button", { name: "Remove bookmark" })[0],
  );
  await screen.findByText("Fixture question 21");
  await act(async () => {
    resolveOldPage({ total: 22, data: [bookmark(21), bookmark(22)] });
  });
  await waitFor(() => expect(bookmarksAPI.getAll).toHaveBeenCalledTimes(3));
  expect(screen.queryByText("Fixture question 1")).not.toBeInTheDocument();
  fireEvent.click(
    await screen.findByRole("button", { name: /load more questions/i }),
  );
  expect(await screen.findByText("Fixture question 22")).toBeInTheDocument();
  expect(screen.getAllByText("Fixture question 21")).toHaveLength(1);
});

it("does not retain another learner's saved items or reports after an identity switch", async () => {
  bookmarksAPI.getAll.mockResolvedValueOnce({ total: 1, data: [resource(1)] });
  bookmarksAPI.getAll.mockResolvedValueOnce({ total: 1, data: [resource(2)] });
  const page = mountPage();
  fireEvent.click(screen.getByRole("button", { name: /other resources/i }));
  await screen.findByText("Fixture video 1");
  auth.user = { id: 34 };
  page.rerender(
    <HelmetProvider>
      <MemoryRouter>
        <Bookmarks />
      </MemoryRouter>
    </HelmetProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: /other resources/i }));
  expect(screen.queryByText("Fixture video 1")).not.toBeInTheDocument();
  expect(await screen.findByText("Fixture video 2")).toBeInTheDocument();
});
