import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "../../../App";

const fixture = vi.hoisted(() => ({
  get: vi.fn(),
  history: vi.fn(),
  auth: {},
}));

vi.mock("../../../shared/providers/AuthContext", () => ({
  useAuth: () => fixture.auth,
}));
vi.mock("../../../shared/context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: () => {} }),
}));
vi.mock("../../../shared/lib/dataService", () => ({
  apiClient: { get: fixture.get },
  adminAPI: { getImportHistory: fixture.history },
}));
vi.mock("../../../shared/components/index.jsx", () => ({
  Logo: () => <span>Trstprep</span>,
  PageTransition: ({ children }) => children,
}));

function mount(url, permissions = ["*"]) {
  fixture.auth = {
    user: { id: 32, role: "admin", name: "Admin", permissions },
    authResolved: true,
    loading: false,
    isAdmin: () => true,
    logout: vi.fn(),
  };
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 60_000 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("Admin workspace dashboards", () => {
  beforeEach(() => {
    sessionStorage.clear();
    fixture.get.mockReset();
    fixture.history.mockReset().mockResolvedValue({ data: { data: [] } });
    fixture.get.mockImplementation(async (path) => {
      if (path === "/admin/tests")
        return {
          data: {
            data: {
              statusSummary: {
                draft: 12,
                published: 18,
                scheduled: 3,
                in_review: 2,
              },
            },
          },
        };
      if (path === "/admin/questions/stats")
        return {
          data: {
            data: {
              overview: {
                active_questions: 48,
                orphaned_questions: 0,
                draft_questions: 8,
                total_questions: 56,
                mcq_questions: 40,
                practice_questions: 5,
              },
            },
          },
        };
      return { data: { data: path === "/admin/recent-activity" ? [] : {} } };
    });
  });

  it("opens Content Builder directly, using bounded editorial data and no operations requests", async () => {
    mount("/admin?workspace=content-builder");
    expect(
      await screen.findByRole("heading", { name: "Content Builder Dashboard" }),
    ).toBeInTheDocument();
    const overview = within(
      await screen.findByRole("region", { name: "Editorial overview" }),
    );
    expect(await overview.findByText("12")).toBeInTheDocument();
    expect(overview.getByText("48")).toBeInTheDocument();
    expect(overview.getByText("18")).toBeInTheDocument();
    expect(overview.getByText("3")).toBeInTheDocument();
    expect(overview.getByText("8")).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("region", { name: "Question inventory" }),
      ).getByText("56"),
    ).toBeInTheDocument();
    expect(overview.getByText("0")).toBeInTheDocument();
    expect(fixture.get).toHaveBeenCalledWith(
      "/admin/tests",
      expect.objectContaining({
        params: { statusSummary: "true", status: "draft", limit: 1 },
      }),
    );
    expect(fixture.get.mock.calls.map(([path]) => path).sort()).toEqual([
      "/admin/questions/stats",
      "/admin/tests",
    ]);
    const reports = within(
      screen.getByRole("region", { name: "Content reports" }),
    );
    expect(
      reports.getByRole("link", { name: /Diagnostic Health/ }),
    ).toHaveAttribute("href", "/admin/diagnostic-health");
    expect(screen.getByRole("link", { name: /^New test/i })).toHaveAttribute(
      "href",
      "/admin/tests?create=true",
    );
    expect(
      screen.getByRole("link", { name: /^Add question/i }),
    ).toHaveAttribute("href", "/admin/questions?create=true");
    expect(
      reports.getByRole("link", { name: /Question Intelligence/ }),
    ).toHaveAttribute("href", "/admin/question-intelligence");
    expect(
      within(screen.getByRole("region", { name: "Content tools" })).getByRole(
        "link",
        { name: /AI Test Builder/ },
      ),
    ).toHaveAttribute("href", "/admin/ai-test-builder");
    expect(fixture.history).not.toHaveBeenCalled();
    fireEvent.click(
      within(screen.getByRole("region", { name: "Content tools" })).getByRole(
        "button",
        { name: "View import history" },
      ),
    );
    expect(
      await screen.findByRole("heading", { name: "Import History" }),
    ).toBeInTheDocument();
    expect(fixture.history).toHaveBeenCalledWith(20);
  });

  it("shows real category distribution and coalesces scoped content refreshes", async () => {
    let count = 14;
    fixture.get.mockImplementation(async (path) => {
      if (path === "/admin/tests")
        return { data: { data: { statusSummary: { draft: count } } } };
      return {
        data: {
          data: {
            overview: { active_questions: 100, orphaned_questions: 4 },
            categories: [
              { category_name: "Mock tests", count: 65 },
              { category_name: "Previous-year papers", count: 35 },
            ],
          },
        },
      };
    });
    mount("/admin?workspace=content-builder");
    const overview = within(
      await screen.findByRole("region", { name: "Editorial overview" }),
    );
    expect(await overview.findByText("14")).toBeInTheDocument();
    expect(overview.getByText(/Latest update:/)).toHaveAttribute("datetime");
    const breakdown = within(
      await screen.findByRole("region", { name: "Question bank by category" }),
    );
    expect(breakdown.getByText("Mock tests")).toBeInTheDocument();
    expect(breakdown.getByText("65 · 65.0%")).toBeInTheDocument();
    expect(breakdown.getByText("35 · 35.0%")).toBeInTheDocument();

    count = 15;
    for (let event = 0; event < 4; event++) {
      window.dispatchEvent(
        new CustomEvent("admin:cache-invalidate", {
          detail: { scopes: ["tests"] },
        }),
      );
    }
    expect(await overview.findByText("15")).toHaveClass(
      "editorial-value-change",
    );
    const requestPaths = fixture.get.mock.calls.map(([path]) => path);
    expect(requestPaths.filter((path) => path === "/admin/tests")).toHaveLength(
      2,
    );
    expect(
      requestPaths.filter((path) => path === "/admin/questions/stats"),
    ).toHaveLength(1);
  });

  it("keeps the existing Management dashboard and loads content only after switching", async () => {
    mount("/admin");
    expect(
      await screen.findByRole(
        "heading",
        { name: "Management Dashboard" },
        { timeout: 3500 },
      ),
    ).toBeInTheDocument();
    const reports = within(
      await screen.findByRole("region", { name: "Management reports" }),
    );
    expect(reports.getByRole("link", { name: "Payments" })).toHaveAttribute(
      "href",
      "/admin/payments",
    );
    expect(fixture.get.mock.calls.map(([path]) => path).sort()).toEqual([
      "/admin/analytics",
      "/admin/recent-activity",
      "/admin/stats",
    ]);
    const managementTools = screen.getByRole("region", {
      name: "Management tools",
    });
    expect(
      within(managementTools).getByRole("heading", {
        name: "Quick Actions & Shortcuts",
      }),
    ).toBeInTheDocument();
    const managementCardClass = managementTools.className;
    const switcher = within(
      screen.getByRole("group", { name: "Admin workspace" }),
    );
    fireEvent.click(switcher.getByRole("button", { name: "Content Builder" }));
    expect(
      await screen.findByRole("region", { name: "Editorial overview" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Management reports" }),
    ).not.toBeInTheDocument();
    const contentTools = screen.getByRole("region", { name: "Content tools" });
    expect(contentTools).toHaveClass(managementCardClass);
    expect(
      within(contentTools).getByRole("heading", {
        name: "Quick Actions & Shortcuts",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("region", { name: "Editorial review" }),
    ).toBeInTheDocument();
  });

  it("does not fetch test metrics or expose editing actions without access", async () => {
    mount("/admin?workspace=content-builder", ["content:view"]);
    expect(
      await screen.findByRole("region", { name: "Content tools" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "Editorial overview" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /^New test/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: /Diagnostic Health/ }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "View import history" }),
    ).not.toBeInTheDocument();
    expect(fixture.get).not.toHaveBeenCalled();
  });

  it.each(["question-intelligence", "ai-test-builder"])(
    "blocks direct access to %s without assessment permissions",
    async (page) => {
      mount(`/admin/${page}`, ["content:view"]);
      expect(
        await screen.findByRole("heading", { name: "Access Denied" }),
      ).toBeInTheDocument();
      expect(fixture.get).not.toHaveBeenCalled();
    },
  );

  it("distinguishes a failed count from zero and refreshes from the overview", async () => {
    fixture.get.mockImplementation(async (path) => {
      if (path === "/admin/tests") throw new Error("unavailable");
      return {
        data: {
          data: { overview: { active_questions: 0, orphaned_questions: 0 } },
        },
      };
    });
    mount("/admin?workspace=content-builder", ["tests:view"]);
    const overview = within(
      await screen.findByRole("region", { name: "Editorial overview" }),
    );
    expect(
      (await overview.findAllByText("Unavailable"))[0],
    ).toBeInTheDocument();
    expect(overview.getAllByText("0")).toHaveLength(2);
    expect(
      screen.queryByRole("link", { name: /^New test/i }),
    ).not.toBeInTheDocument();
    fireEvent.click(overview.getByRole("button", { name: "Refresh overview" }));
    await waitFor(() =>
      expect(
        fixture.get.mock.calls.filter(([path]) => path === "/admin/tests"),
      ).toHaveLength(2),
    );
  });
});
