import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, Link } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import CurrentAffairs from "../pages/study/CurrentAffairs";
import CurrentAffairsDetail from "../pages/public/CurrentAffairsDetail";
import { api } from "../shared/lib/dataService";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null, isAuthenticated: false }),
}));

vi.mock("../shared/lib/dataService", () => ({
  api: { get: vi.fn(), post: vi.fn() },
  isCancel: (error) =>
    error?.name === "CanceledError" || error?.code === "ERR_CANCELED",
}));

const article = {
  id: 7,
  title: "Union Budget 2026 explained",
  category: "Economy",
  excerpt: "Key allocations from this year's budget.",
};

const renderList = () =>
  render(
    <HelmetProvider>
      <MemoryRouter>
        <CurrentAffairs />
      </MemoryRouter>
    </HelmetProvider>,
  );

const renderDetail = (id = "7") =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/current-affairs/" + id]}>
        <Link to="/current-affairs/missing">Open missing article</Link>
        <Routes>
          <Route
            path="/current-affairs/:caId"
            element={<CurrentAffairsDetail />}
          />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

beforeEach(() => {
  api.get.mockReset();
  api.post.mockReset();
});

describe("Current Affairs list", () => {
  it("renders articles returned for the selected date", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: [article] },
    });

    renderList();

    expect(
      await screen.findByText("Union Budget 2026 explained"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/showing the latest/i)).not.toBeInTheDocument();
  });

  it("shows an error with a working Retry instead of a silent empty page", async () => {
    const user = userEvent.setup();
    api.get
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce({ data: { success: true, data: [article] } });

    renderList();

    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText("Failed to load articles")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByText("Union Budget 2026 explained"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).not.toBeInTheDocument();
  });

  it("treats success:false as an error rather than no data", async () => {
    api.get.mockResolvedValue({
      data: { success: false, message: "upstream failed" },
    });

    renderList();

    expect(await screen.findByText("Something went wrong")).toBeInTheDocument();
    expect(screen.getByText("Failed to load articles")).toBeInTheDocument();
  });

  it("falls back to the latest articles when the selected date has none", async () => {
    api.get
      .mockResolvedValueOnce({ data: { success: true, data: [] } })
      .mockResolvedValueOnce({ data: { success: true, data: [article] } });

    renderList();

    expect(
      await screen.findByText(
        /No current affairs were published for .*Showing the latest available articles instead/i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Union Budget 2026 explained")).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith(
      "/api/current-affairs?limit=20",
      expect.anything(),
    );
  });

  it("renders the atomic fallback without requesting the same feed again", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: [article], fallbackApplied: true },
    });
    renderList();
    expect(await screen.findByText(article.title)).toBeInTheDocument();
    expect(
      screen.getByText(/showing the latest available articles instead/i),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get.mock.calls[0][0]).toContain("&fallback=latest");
  });

  it("handles an entirely empty atomic fallback without a duplicate request", async () => {
    api.get.mockResolvedValue({
      data: { success: true, data: [], fallbackApplied: true },
    });
    renderList();
    expect(await screen.findByText("No Articles Found")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("switches category locally without making another article request", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue({
      data: { success: true, data: [article] },
    });
    renderList();
    expect(await screen.findByText(article.title)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sports" }));
    expect(screen.queryByText(article.title)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Economy" }));
    expect(screen.getByText(article.title)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("reports a failed latest-feed fallback instead of claiming no published articles", async () => {
    api.get
      .mockResolvedValueOnce({ data: { success: true, data: [] } })
      .mockResolvedValueOnce({ data: { success: false } });
    renderList();
    expect(
      await screen.findByText("Failed to load articles"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/No current affairs have been published/),
    ).not.toBeInTheDocument();
  });

  it("shows the empty state only when nothing has been published at all", async () => {
    api.get.mockResolvedValue({ data: { success: true, data: [] } });

    renderList();

    expect(await screen.findByText("No Articles Found")).toBeInTheDocument();
    expect(
      screen.getByText("No current affairs have been published yet."),
    ).toBeInTheDocument();
  });
});

describe("Current Affairs detail", () => {
  it("renders a fetched article without crashing", async () => {
    api.get.mockResolvedValue({
      data: {
        success: true,
        data: {
          id: 7,
          title: "Union Budget 2026 explained",
          content: "<p>Full budget coverage.</p>",
          category: "Economy",
        },
      },
    });

    renderDetail();

    expect(
      await screen.findByRole("heading", {
        name: "Union Budget 2026 explained",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Full budget coverage.")).toBeInTheDocument();
  });

  it("separates a load failure from a missing article and retries", async () => {
    const user = userEvent.setup();
    api.get
      .mockRejectedValueOnce({ response: { status: 500 } })
      .mockResolvedValueOnce({
        data: {
          success: true,
          data: { id: 7, title: "Recovered article", content: "Body" },
        },
      });

    renderDetail();

    expect(
      await screen.findByText(/Something went wrong: Failed to load article/),
    ).toBeInTheDocument();
    expect(screen.queryByText("Article not found")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));

    expect(
      await screen.findByRole("heading", { name: "Recovered article" }),
    ).toBeInTheDocument();
  });

  it("does not show the previous article after opening a missing article", async () => {
    const user = userEvent.setup();
    api.get
      .mockResolvedValueOnce({ data: { success: true, data: article } })
      .mockRejectedValueOnce({ response: { status: 404 } });
    renderDetail();
    expect(
      await screen.findByRole("heading", { name: article.title }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("link", { name: "Open missing article" }),
    );
    expect(await screen.findByText("Article not found")).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: article.title }),
    ).not.toBeInTheDocument();
  });

  it("shows Article not found for a 404", async () => {
    api.get.mockRejectedValue({ response: { status: 404 } });

    renderDetail("999");

    await waitFor(() =>
      expect(screen.getByText("Article not found")).toBeInTheDocument(),
    );
  });
});
