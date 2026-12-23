import { fireEvent, render, screen } from "@testing-library/react";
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
  bookmarksAPI: { getAll: vi.fn(), getCount: vi.fn() },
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
  fireEvent.click(screen.getByRole("button", { name: /load more questions/i }));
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
