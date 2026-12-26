import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import BlogManager from "../study-materials/BlogManager";
import PaymentsManager from "../subscriptions-monetization/PaymentsManager";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  getTransactions: vi.fn(),
  getPaymentStats: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../../../shared/lib/dataService.js", () => ({
  apiClient: { get: mocks.get },
  adminAPI: {
    getTransactions: mocks.getTransactions,
    getPaymentStats: mocks.getPaymentStats,
  },
}));
vi.mock("react-hot-toast", () => ({
  default: mocks.toast,
  toast: mocks.toast,
}));
vi.mock("../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: vi.fn(),
}));

const list = (data) => ({ data: { success: true, data, total: data.length } });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const article = (id, title) => ({
  id,
  title,
  slug: "fixture",
  status: "draft",
});
const transaction = (id, userName) => ({
  id,
  userName,
  amount: 10,
  status: "success",
});

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getPaymentStats.mockResolvedValue({
    data: { success: true, data: {} },
  });
});

it("does not replace a newer article filter with the earlier response", async () => {
  const first = deferred();
  mocks.get.mockImplementation((url) =>
    url.startsWith("/blogs/categories")
      ? Promise.resolve(list([]))
      : url.includes("status=draft")
        ? Promise.resolve(list([article(2, "Current article")]))
        : first.promise,
  );
  render(<BlogManager />);
  await waitFor(() =>
    expect(mocks.get).toHaveBeenCalledWith(
      expect.stringContaining("/blogs/admin/list?"),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    ),
  );
  const oldSignal = mocks.get.mock.calls.find(([url]) =>
    url.includes("/blogs/admin/list"),
  )[1].signal;
  fireEvent.change(screen.getByLabelText("Filter blog articles by status"), {
    target: { value: "draft" },
  });
  expect(await screen.findByText("Current article")).toBeInTheDocument();
  expect(oldSignal.aborted).toBe(true);
  await act(async () => {
    first.resolve(list([article(1, "Old article")]));
  });
  expect(screen.getByText("Current article")).toBeInTheDocument();
  expect(screen.queryByText("Old article")).not.toBeInTheDocument();
});

it("does not replace current payment rows with an older filter response", async () => {
  const first = deferred();
  mocks.getTransactions.mockImplementation(({ status }) =>
    status === "success"
      ? Promise.resolve(list([transaction(2, "Current payment user")]))
      : first.promise,
  );
  render(<PaymentsManager />);
  await waitFor(() => expect(mocks.getTransactions).toHaveBeenCalledTimes(1));
  const oldSignal = mocks.getTransactions.mock.calls[0][1].signal;
  fireEvent.change(screen.getByLabelText("Status filter"), {
    target: { value: "success" },
  });
  expect(await screen.findByText("Current payment user")).toBeInTheDocument();
  expect(oldSignal.aborted).toBe(true);
  await act(async () => {
    first.resolve(list([transaction(1, "Old payment user")]));
  });
  expect(screen.getByText("Current payment user")).toBeInTheDocument();
  expect(screen.queryByText("Old payment user")).not.toBeInTheDocument();
});

it("keeps server-matched articles by excerpt instead of filtering the page again", async () => {
  mocks.get.mockImplementation((url) =>
    Promise.resolve(
      list(
        url.includes("search=grammar")
          ? [{ ...article(2, "Study tips"), excerpt: "Practice grammar daily" }]
          : [],
      ),
    ),
  );
  render(<BlogManager />);
  await screen.findByText("No blog posts found");
  fireEvent.change(screen.getByLabelText("Search blog articles"), {
    target: { value: "grammar" },
  });
  expect(await screen.findByText("Study tips")).toBeInTheDocument();
});

it("displays a payment load error and retries rather than claiming there are no transactions", async () => {
  mocks.getTransactions
    .mockRejectedValueOnce(new Error("Fixture payment outage"))
    .mockResolvedValueOnce(list([transaction(2, "Recovered payment user")]));
  render(<PaymentsManager />);
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fixture payment outage",
  );
  expect(screen.queryByText("No Transactions Found")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Recovered payment user")).toBeInTheDocument();
});

it("does not toast successful article refresh after a failed reload; can retry", async () => {
  mocks.get.mockImplementation((url) =>
    Promise.resolve(
      list(
        url.startsWith("/blogs/categories")
          ? []
          : [article(1, "First article")],
      ),
    ),
  );
  render(<BlogManager />);
  await screen.findByText("First article");
  mocks.get.mockImplementation((url) =>
    url.startsWith("/blogs/categories")
      ? Promise.resolve(list([]))
      : Promise.reject(new Error("Fixture blog outage")),
  );
  fireEvent.click(screen.getByTitle("Refresh articles"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fixture blog outage",
  );
  expect(mocks.toast.success).not.toHaveBeenCalled();
  mocks.get.mockResolvedValue(list([article(2, "Recovered article")]));
  fireEvent.click(screen.getByRole("button", { name: "Retry" }));
  expect(await screen.findByText("Recovered article")).toBeInTheDocument();
});
