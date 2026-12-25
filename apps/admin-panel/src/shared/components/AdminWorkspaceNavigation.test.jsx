import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  MemoryRouter,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import AdminLayout from "./AdminLayout";
import adminNavConfig from "../config/adminNavConfig";
import {
  categoriesForWorkspace,
  CONTENT_BUILDER,
  MANAGEMENT,
  workspaceForLocation,
} from "../config/adminWorkspaces";

const auth = vi.hoisted(() => ({ user: null, logout: vi.fn() }));
vi.mock("../providers/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("../context/ThemeContext", () => ({
  useTheme: () => ({ isDarkMode: false, toggleDarkMode: () => {} }),
}));
vi.mock("./index.jsx", () => ({
  Logo: () => <span>Trstprep</span>,
  PageTransition: ({ children }) => children,
}));
vi.mock("./common/CommandPalette.jsx", () => ({ default: () => null }));

function RouteFixture() {
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <output data-testid="fixture-url">
        {location.pathname + location.search + location.hash}
      </output>
      <form>
        <label>
          Edit title
          <input defaultValue="Original title" />
        </label>
      </form>
      <button onClick={() => navigate(-1)}>Back in fixture</button>
    </>
  );
}

function mount(url) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<RouteFixture />} />
          <Route path="*" element={<RouteFixture />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

const toggle = (name) =>
  within(screen.getByRole("group", { name: "Admin workspace" })).getByRole(
    "button",
    { name },
  );

const mobile = async () =>
  within(
    // The shortcuts component is lazy-loaded; wait for its actual accessible
    // navigation mount rather than assuming module import finishes in 1s.
    await screen.findByRole(
      "navigation",
      { name: "Mobile workspace shortcuts" },
      { timeout: 5000 },
    ),
  );

const url = () => screen.getByTestId("fixture-url").textContent;

describe("Admin workspace navigation", () => {
  beforeEach(() => {
    sessionStorage.clear();
    auth.user = { id: 12, name: "Admin", permissions: ["*"] };
  });

  it("swaps both navigation surfaces without duplicating content pages", async () => {
    mount("/admin");
    const sidebar = within(
      screen.getByRole("navigation", { name: "Sidebar navigation" }),
    );
    const bar = await mobile();
    expect(toggle("Management")).toHaveAttribute("aria-pressed", "true");
    expect(
      sidebar.getByRole("button", { name: /Website Management/i }),
    ).toBeInTheDocument();
    expect(
      sidebar.queryByRole("button", { name: "Exams & Categories" }),
    ).not.toBeInTheDocument();
    expect(bar.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Home",
      "Reports",
      "Users",
      "Site",
      "System",
    ]);
    expect(bar.getByRole("button", { name: "More" })).toBeVisible();

    fireEvent.click(toggle("Content Builder"));
    expect(url()).toBe("/admin?workspace=content-builder");
    expect(toggle("Content Builder")).toHaveAttribute("aria-pressed", "true");
    expect(
      sidebar.getByRole("button", { name: "Exams & Categories" }),
    ).toBeInTheDocument();
    expect(
      sidebar.queryByRole("button", { name: /Website Management/i }),
    ).not.toBeInTheDocument();
    expect(bar.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "Home",
      "Exams",
      "Tests",
      "Bank",
      "Content",
    ]);
    expect(bar.getByRole("button", { name: "More" })).toBeVisible();
    expect(bar.getAllByRole("link")).toHaveLength(5);
    expect(bar.getByRole("link", { name: "Home" })).toHaveAttribute(
      "href",
      "/admin?workspace=content-builder",
    );
  }, 15000);

  it("restores the last URL and filters per mode, including after remount and Back", () => {
    const first = mount("/admin/exam-info/ssc-cgl?year=2026#pattern");
    expect(toggle("Content Builder")).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(toggle("Management"));
    expect(url()).toBe("/admin");
    fireEvent.click(toggle("Content Builder"));
    expect(url()).toBe("/admin/exam-info/ssc-cgl?year=2026#pattern");
    fireEvent.click(screen.getByRole("button", { name: "Back in fixture" }));
    expect(toggle("Management")).toHaveAttribute("aria-pressed", "true");
    first.unmount();
    mount("/admin");
    fireEvent.click(toggle("Content Builder"));
    expect(url()).toBe("/admin/exam-info/ssc-cgl?year=2026#pattern");
  });

  it("shows only remaining current-workspace pages under More", async () => {
    mount("/admin/questions");
    const bar = await mobile();
    fireEvent.click(bar.getByRole("button", { name: "More" }));
    const drawer = within(
      screen.getByRole("navigation", { name: "Mobile navigation drawer" }),
    );
    const assessments = drawer.getByRole("button", { name: "Assessments" });
    if (assessments.getAttribute("aria-expanded") !== "true")
      fireEvent.click(assessments);
    expect(
      drawer.getByRole("link", { name: "Test Series" }),
    ).toBeInTheDocument();
    expect(
      drawer.getByRole("link", { name: "AI Test Builder" }),
    ).toHaveAttribute("href", "/admin/ai-test-builder");
    expect(
      drawer.getByRole("link", { name: "Question Intelligence" }),
    ).toHaveAttribute("href", "/admin/question-intelligence");
    expect(
      drawer.queryByRole("link", { name: "Question Bank" }),
    ).not.toBeInTheDocument();
    expect(
      drawer.queryByRole("button", { name: /Users & Access/i }),
    ).not.toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(bar.getByRole("button", { name: "More" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("allows cancelling a switch without losing edits", async () => {
    const confirm = vi.fn().mockReturnValue(false);
    vi.stubGlobal("confirm", confirm);
    try {
      mount("/admin/tests");
      await mobile();
      fireEvent.input(screen.getByRole("textbox", { name: "Edit title" }), {
        target: { value: "New draft title" },
      });
      fireEvent.click(toggle("Management"));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(url()).toBe("/admin/tests");
      expect(screen.getByRole("textbox", { name: "Edit title" })).toHaveValue(
        "New draft title",
      );
      confirm.mockReturnValue(true);
      fireEvent.click(toggle("Management"));
      expect(url()).toBe("/admin");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("omits forbidden shortcuts and doesn't reopen a saved page after permissions change", async () => {
    auth.user = { id: 12, name: "Admin", permissions: ["tests:view"] };
    sessionStorage.setItem(
      "trstprep.admin.workspace.12.content-builder",
      "/admin/diagnostic-health",
    );
    mount("/admin");
    const bar = await mobile();
    expect(bar.queryByRole("link", { name: "Users" })).not.toBeInTheDocument();
    fireEvent.click(toggle("Content Builder"));
    expect(url()).toBe("/admin?workspace=content-builder");
    expect(bar.getByRole("link", { name: "Tests" })).toHaveAttribute(
      "href",
      "/admin/tests",
    );
    await waitFor(() =>
      expect(
        bar.queryByRole("link", { name: "Content" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("keeps one owner per original page and places contextual links correctly", () => {
    const originals = adminNavConfig.categories.flatMap(({ items }) => items);
    const split = [MANAGEMENT, CONTENT_BUILDER].map((mode) =>
      categoriesForWorkspace(adminNavConfig.categories, mode).flatMap(
        ({ items }) => items,
      ),
    );
    const paths = (items) =>
      items
        .flatMap((item) =>
          (item.views.length ? item.views : [item]).map(
            ({ path }) => path.split("?")[0],
          ),
        )
        .filter((path) => path !== "/admin")
        .sort();
    expect(paths(split.flat())).toEqual(paths(originals));
    expect(
      workspaceForLocation({ pathname: "/admin/live-proctoring/123" }),
    ).toBe(MANAGEMENT);
    expect(workspaceForLocation({ pathname: "/admin/faqs" })).toBe(MANAGEMENT);
    expect(workspaceForLocation({ pathname: "/admin/diagnostic-health" })).toBe(
      CONTENT_BUILDER,
    );
  });
});
