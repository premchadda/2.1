import { cloneElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HelmetProvider } from "react-helmet-async";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, expect, it, vi } from "vitest";
import BlogDetail from "../pages/public/BlogDetail";
import Community from "../pages/community/Community";
import ReferAndEarn from "../pages/dashboard/ReferAndEarn";

const api = vi.hoisted(() => ({ get: vi.fn() }));
const viewer = vi.hoisted(() => ({ user: null }));
vi.mock("../shared/lib/dataService", () => ({
  default: api,
  apiClient: api,
  api,
  isCancel: (error) => error?.code === "ERR_CANCELED",
}));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => viewer,
}));

const data = (value) => ({ data: { success: true, data: value } });
function renderPage(element, route = "/") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const tree = () => (
    <HelmetProvider>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[route]}>
          {cloneElement(element)}
        </MemoryRouter>
      </QueryClientProvider>
    </HelmetProvider>
  );
  const result = render(tree());
  return { ...result, update: () => result.rerender(tree()) };
}

beforeEach(() => {
  viewer.user = null;
  api.get.mockReset();
});

it("opens the next blog article after a previous lookup failed", async () => {
  api.get
    .mockRejectedValueOnce({ response: { status: 404 } })
    .mockResolvedValueOnce(
      data({ title: "Article B", content: "<p>Full article.</p>" }),
    );
  const user = userEvent.setup();
  renderPage(
    <>
      <Link to="/blog/article-b">Open Article B</Link>
      <Routes>
        <Route path="/blog/:id" element={<BlogDetail />} />
      </Routes>
    </>,
    "/blog/missing",
  );
  expect(await screen.findByText("Blog Not Found")).toBeInTheDocument();
  await user.click(screen.getByRole("link", { name: "Open Article B" }));
  expect(
    await screen.findByRole("heading", { name: "Article B" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Full article.")).toBeInTheDocument();
});

it("loads Study Circle metadata only when its tab opens", async () => {
  api.get.mockResolvedValue(data([]));
  const user = userEvent.setup();
  renderPage(<Community />, "/community");
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("/api/doubts/categories"),
  );
  expect(api.get).not.toHaveBeenCalledWith("/api/study-groups/categories");
  await user.click(screen.getByRole("button", { name: /Study Circles/ }));
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith("/api/study-groups/categories"),
  );
});

it("never requests private referral stats for guests and clears account data at sign-out", async () => {
  api.get.mockImplementation(async (path) =>
    data(
      path === "/api/referrals"
        ? { referralCode: "ACCOUNT-ONE" }
        : { rewards: [] },
    ),
  );
  const page = renderPage(<ReferAndEarn />, "/refer-and-earn");
  await waitFor(() =>
    expect(api.get).toHaveBeenCalledWith(
      "/api/referrals/config",
      expect.anything(),
    ),
  );
  expect(api.get).toHaveBeenCalledTimes(1);
  viewer.user = { id: 1 };
  page.update();
  expect(await screen.findByText("ACCOUNT-ONE")).toBeInTheDocument();
  viewer.user = null;
  page.update();
  expect(screen.queryByText("ACCOUNT-ONE")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Copy Code" })).toBeDisabled();
  expect(
    api.get.mock.calls.filter(([url]) => url === "/api/referrals"),
  ).toHaveLength(1);
});

it("does not reveal another account's study circles after an account switch", async () => {
  api.get.mockImplementation(async (path) =>
    data(
      path === "/api/study-groups/my" && viewer.user?.id === 1
        ? [
            {
              id: 9,
              name: "Account One Private Circle",
              description: "Private",
            },
          ]
        : [],
    ),
  );
  viewer.user = { id: 1 };
  const page = renderPage(<Community />, "/community");
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: /My Circles/ }));
  expect(
    await screen.findByText("Account One Private Circle"),
  ).toBeInTheDocument();
  viewer.user = { id: 2 };
  page.update();
  expect(
    screen.queryByText("Account One Private Circle"),
  ).not.toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /My Circles/ }));
  await waitFor(() =>
    expect(
      api.get.mock.calls.filter(([url]) => url === "/api/study-groups/my"),
    ).toHaveLength(2),
  );
  expect(
    screen.queryByText("Account One Private Circle"),
  ).not.toBeInTheDocument();
});
