import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import ModerationManager from "../moderation/ModerationManager";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  put: vi.fn(),
  getModerationDoubts: vi.fn(),
  getModerationStats: vi.fn(),
  updateDoubtStatus: vi.fn(),
  deleteDoubt: vi.fn(),
}));
vi.mock("../../../shared/lib/dataService", () => ({
  adminAPI: { ...mocks, apiClient: { get: mocks.get, put: mocks.put } },
}));
const ok = (data, total = data.length) => ({
  data: {
    success: true,
    data,
    page: 1,
    total,
    totalPages: Math.max(1, Math.ceil(total / 20)),
  },
});
const doubt = (id, title) => ({
  id,
  title,
  status: "open",
  user_name: "Fixture moderator case",
});
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue(ok([]));
  mocks.getModerationStats.mockResolvedValue({
    data: { success: true, data: { total: 21, open: 21 } },
  });
  mocks.getModerationDoubts.mockResolvedValue(
    ok([doubt(1, "Fixture doubt")], 21),
  );
});
const openQueue = () =>
  fireEvent.click(screen.getByRole("button", { name: /Doubts Queue/ }));

it("defaults a moderation-only reader to the authorized queue and never requests practice data", async () => {
  render(
    <ModerationManager
      canReadPractice={false}
      canEditReports={false}
      canEditDoubts={false}
      canDeleteDoubts={false}
    />,
  );
  expect(await screen.findByText("Fixture doubt")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: /Saved Questions/ }),
  ).toBeDisabled();
  expect(
    screen.getByRole("button", { name: /Reported Content/ }),
  ).toBeDisabled();
  expect(screen.getByTitle("Resolve")).toBeDisabled();
  expect(screen.getByTitle("Hide")).toBeDisabled();
  expect(screen.getByTitle("Delete")).toBeDisabled();
  expect(mocks.get).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() =>
    expect(mocks.getModerationDoubts).toHaveBeenCalledTimes(2),
  );
  expect(mocks.get).not.toHaveBeenCalled();
  expect(mocks.updateDoubtStatus).not.toHaveBeenCalled();
  expect(mocks.deleteDoubt).not.toHaveBeenCalled();
});

it("does not let a stale queue response replace the new status filter", async () => {
  const first = deferred();
  const second = deferred();
  mocks.getModerationDoubts.mockImplementation((params) =>
    params.status === "resolved" ? second.promise : first.promise,
  );
  render(<ModerationManager />);
  openQueue();
  await waitFor(() =>
    expect(mocks.getModerationDoubts).toHaveBeenCalledTimes(1),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "resolved", exact: true }),
  );
  await act(async () =>
    second.resolve(
      ok([{ ...doubt(2, "Current resolved doubt"), status: "resolved" }]),
    ),
  );
  expect(await screen.findByText("Current resolved doubt")).toBeInTheDocument();
  await act(async () => first.resolve(ok([doubt(1, "Old doubt")])));
  expect(screen.getByText("Current resolved doubt")).toBeInTheDocument();
  expect(screen.queryByText("Old doubt")).not.toBeInTheDocument();
});

it("debounces typing and resets the page for search and filters", async () => {
  render(<ModerationManager />);
  openQueue();
  await screen.findByText("Fixture doubt");
  fireEvent.click(screen.getByRole("button", { name: /Next/i }));
  await waitFor(() =>
    expect(mocks.getModerationDoubts.mock.calls.at(-1)[0].page).toBe(2),
  );
  const search = screen.getByPlaceholderText("Search doubts or user... (/)");
  const before = mocks.getModerationDoubts.mock.calls.length;
  fireEvent.change(search, { target: { value: "p" } });
  fireEvent.change(search, { target: { value: "pe" } });
  fireEvent.change(search, { target: { value: "pending" } });
  await waitFor(() =>
    expect(mocks.getModerationDoubts.mock.calls.at(-1)[0]).toMatchObject({
      page: 1,
      search: "pending",
    }),
  );
  expect(mocks.getModerationDoubts).toHaveBeenCalledTimes(before + 1);
  fireEvent.click(
    screen.getByRole("button", { name: "resolved", exact: true }),
  );
  await waitFor(() =>
    expect(mocks.getModerationDoubts.mock.calls.at(-1)[0]).toMatchObject({
      page: 1,
      search: "pending",
      status: "resolved",
    }),
  );
});

it("shows a retryable error instead of a falsely empty queue", async () => {
  mocks.getModerationDoubts.mockRejectedValueOnce(
    new Error("Fixture queue outage"),
  );
  render(<ModerationManager />);
  openQueue();
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fixture queue outage",
  );
  expect(screen.queryByText("No doubts found")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Fixture doubt")).toBeInTheDocument();
});
