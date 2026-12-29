import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  render,
  renderHook,
  act,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route, Link } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import CurrentAffairs from "../pages/study/CurrentAffairs";
import CurrentAffairsDetail from "../pages/public/CurrentAffairsDetail";
import { api } from "../shared/lib/dataService";
import {
  localDateKey,
  parseReaderDate,
  useSavedNews,
} from "../pages/study/currentAffairsReader";

const auth = vi.hoisted(() => ({
  user: null,
  isAuthenticated: false,
  authResolved: true,
}));

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => auth,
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
  Object.assign(auth, {
    user: null,
    isAuthenticated: false,
    authResolved: true,
  });
  window.localStorage.clear();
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

describe("Mobile current affairs reader", () => {
  const renderMobile = (path = "/current-affairs") =>
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/current-affairs" element={<CurrentAffairs />} />
            <Route
              path="/current-affairs/:caId"
              element={<CurrentAffairsDetail />}
            />
            <Route path="/quizzes" element={<h1>Quiz catalogue</h1>} />
            <Route path="/" element={<h1>Home page</h1>} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );

  beforeEach(() => {
    vi.spyOn(window, "matchMedia").mockImplementation(() => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
  });
  afterEach(() => vi.restoreAllMocks());

  it("opens the dated digest, moves day by day, and prevents future dates", async () => {
    const user = userEvent.setup();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayKey = localDateKey(yesterday);
    const todayKey = localDateKey(new Date());
    api.get.mockImplementation(async (url) => ({
      data: {
        success: true,
        data: [
          {
            ...article,
            title: url.includes(todayKey) ? "Today article" : "Earlier article",
          },
        ],
        fallbackApplied: false,
      },
    }));
    renderMobile(`/current-affairs?date=${yesterdayKey}`);
    expect(
      await screen.findByRole("link", { name: "Earlier article" }),
    ).toHaveAttribute("href", `/current-affairs/7?date=${yesterdayKey}`);
    expect(api.get.mock.calls[0][0]).toContain(`date=${yesterdayKey}`);
    await user.click(screen.getByRole("button", { name: "Next day" }));
    expect(
      await screen.findByRole("link", { name: "Today article" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next day" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Previous day" }));
    expect(
      await screen.findByRole("link", { name: "Earlier article" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Go to today" }));
    expect(
      await screen.findByRole("link", { name: "Today article" }),
    ).toBeInTheDocument();
  });

  it("renders the actual single-article digest body with safe markup", async () => {
    api.get.mockResolvedValue({
      data: {
        success: true,
        fallbackApplied: false,
        data: [
          {
            ...article,
            content:
              "<p>First real paragraph</p><ul><li>Actual news item</li></ul><script>alert(1)</script>",
          },
        ],
      },
    });
    renderMobile();
    expect(await screen.findByText("First real paragraph")).toBeInTheDocument();
    expect(screen.getByText("Actual news item").tagName).toBe("LI");
    expect(screen.queryByText("alert(1)")).not.toBeInTheDocument();
  });

  it("uses the latest label for fallback material and never invents a cover", async () => {
    api.get.mockResolvedValue({
      data: { success: true, fallbackApplied: true, data: [article] },
    });
    renderMobile();
    expect(
      await screen.findByRole("heading", { name: "Latest current affairs" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/showing the latest available articles instead/i),
    ).toBeInTheDocument();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("saves actual articles locally, reopens from saved news, and removes without a server write", async () => {
    const user = userEvent.setup();
    api.get.mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url.includes("?date=")
          ? [article]
          : {
              ...article,
              content: "<p>Actual article content.</p>",
              language: "en",
            },
        fallbackApplied: false,
      },
    }));
    renderMobile();
    await user.click(
      await screen.findByRole("button", {
        name: `Save news on this device: ${article.title}`,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Saved news" }));
    expect(
      screen.getByRole("heading", { name: "Saved news on this device" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/not synced to your account/)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: article.title }));
    expect(
      await screen.findByText("Actual article content."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Saved on this device" }),
    ).toHaveAttribute("aria-pressed", "true");
    await user.click(
      screen.getByRole("link", { name: "Back to Current Affairs" }),
    );
    await user.click(
      await screen.findByRole("button", {
        name: `Remove ${article.title} from saved news`,
      }),
    );
    expect(screen.getByText("No saved news yet.")).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  it("shows a true guest back link and the unscoped quiz catalogue", async () => {
    const user = userEvent.setup();
    api.get.mockResolvedValue({ data: { success: true, data: [article] } });
    renderMobile();
    expect(screen.getByRole("link", { name: "Back to Home" })).toHaveAttribute(
      "href",
      "/",
    );
    await user.click(screen.getByRole("link", { name: "Browse quizzes" }));
    expect(
      screen.getByRole("heading", { name: "Quiz catalogue" }),
    ).toBeInTheDocument();
  });

  it("uses article-specific quiz rather than a fake dated quiz route", async () => {
    Object.assign(auth, { user: { id: "mobile-user" }, isAuthenticated: true });
    const user = userEvent.setup();
    api.get.mockImplementation(async (url) => ({
      data: {
        success: true,
        data: url.endsWith("/quiz")
          ? { questions: [{ text: "Question body", options: ["A", "B"] }] }
          : { ...article, content: "Reader body", language: "en" },
      },
    }));
    renderMobile("/current-affairs/7");
    await user.click(
      await screen.findByRole("button", { name: "Attempt quiz" }),
    );
    expect(
      await screen.findByRole("heading", { name: `Quiz: ${article.title}` }),
    ).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith("/api/current-affairs/7/quiz");
  });

  it("never mixes local saved news across account changes or unresolved sessions", () => {
    Object.assign(auth, { user: { id: "A" }, isAuthenticated: true });
    const { result, rerender } = renderHook(() => useSavedNews());
    act(() => {
      expect(result.current.toggle(article)).toBe(true);
    });
    expect(result.current.entries).toHaveLength(1);
    Object.assign(auth, { user: { id: "B" }, isAuthenticated: true });
    rerender();
    expect(result.current.entries).toHaveLength(0);
    Object.assign(auth, { user: { id: "A" }, authResolved: false });
    rerender();
    expect(result.current.entries).toHaveLength(0);
    expect(result.current.available).toBe(false);
    auth.authResolved = true;
    rerender();
    expect(result.current.entries).toHaveLength(1);
  });

  it("rejects invalid calendar dates and future dates", () => {
    const today = new Date(2026, 11, 29, 12);
    expect(parseReaderDate("2026-02-30", today)).toEqual(today);
    expect(parseReaderDate("2026-12-30", today)).toEqual(today);
    expect(localDateKey(parseReaderDate("2026-12-28", today))).toBe(
      "2026-12-28",
    );
  });
});
