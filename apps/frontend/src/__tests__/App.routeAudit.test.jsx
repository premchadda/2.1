import { describe, it, expect, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initProPassAuth } from "@trstprep/shared-hooks";
import App from "../App";
import { ThemeProvider } from "../shared/context/ThemeContext";
import { HelmetProvider } from "react-helmet-async";
import { ROUTER_FUTURE_FLAGS } from "../test/routerFutureFlags";

vi.mock("@react-oauth/google", () => ({
  GoogleOAuthProvider: ({ children }) => children,
}));

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false, authResolved: true }),
  AuthProvider: ({ children }) => children,
}));

// main.jsx wires this at the app root. These suites import App directly, so
// repeat the wiring — otherwise /pass renders useProPass's degraded path and
// warns "AuthContext not initialized" on every render.
initProPassAuth(() => ({ user: null }));

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});

const renderRoute = async (route) => {
  const result = render(
    <HelmetProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[route]} future={ROUTER_FUTURE_FLAGS}>
            <App />
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>
    </HelmetProvider>,
  );
  // Drain mount-time fetches inside act() so their state updates are not
  // reported as un-acted (and so the audit is not timing-dependent).
  await act(async () => {});
  return result;
};

// Every static route from App.jsx (params filled with plausible sample values)
const staticRoutes = [
  "/",
  "/login",
  "/signup",
  "/verify-email",
  "/dashboard",
  "/dashboard/ai-planner",
  "/ai-tutor",
  "/dashboard/insights",
  "/dashboard/rankings",
  "/test-series",
  "/tests",
  "/live-tests",
  "/live",
  "/pricing",
  "/results",
  "/test-series/123",
  "/test-series/123/my",
  "/ssc/test-series/my",
  "/ssc/test-series/123",
  "/test-series/1/leaderboard",
  "/study",
  "/study/1",
  "/study/1/2",
  "/exams",
  "/exams-old",
  "/exams/category/1",
  "/exams/category/1/exam/2",
  "/exams/category/1/exam/2/year/2024",
  "/exam/2",
  "/exam-old/2",
  "/exam/2/updates",
  "/exam/2/year/2024",
  "/exam/2/compare",
  "/tag/current-affairs",
  "/videos",
  "/videos/phy/ch1/v1",
  "/videos/1",
  "/analysis",
  "/attempted-tests",
  "/pass",
  "/profile",
  "/settings",
  "/about",
  "/contact",
  "/terms",
  "/privacy",
  "/refund",
  "/faq",
  "/search",
  "/forgot-password",
  "/reset-password",
  "/spaced-repetition",
  "/current-affairs",
  "/current-affairs/1",
  "/previous-year-papers",
  "/pyps",
  "/pyps/ssc",
  "/pyps/ssc/ssc-cgl",
  "/tag/pyps",
  "/tag/pyq",
  "/tag/previous-year-papers",
  "/leaderboard",
  "/refer-and-earn",
  "/practice",
  "/quizzes",
  "/blog",
  "/blog/1",
  "/community",
  "/community/groups/1",
  "/notifications",
  "/bookmarks",
  "/achievements",
  "/error-500",
  "/home",
  "/index.html",
  "/exams-new",
  "/offline",
  "/catalog-quiz/1",
  "/quizzes/tests/1/instructions",
  "/ssc/tests/1/instructions",
  "/ssc/tests/1/result",
  "/ssc/tests/1/review",
  "/ssc/tests/1",
  "/test/1/2/instructions",
  "/test/1/2",
  "/test-result/1/2",
  "/test-review/1/2",
  "/live-test-results/1",
  "/live-tests/1/leaderboard",
  "/live-tests/1",
  "/live-tests/1/review",
  "/pyp/1/test",
  "/practice/subject/math/algebra",
  "/practice/subject/math",
  "/practice/chapter/algebra",
  "/practice/chapter",
  "/practice/exam/ssc",
  "/practice/mistakes",
  "/this-route-does-not-exist",
];

describe("Full route audit: every static route renders or redirects without crashing", () => {
  // jsdom lacks matchMedia/scrollTo used by layout components
  beforeAll(() => {
    window.matchMedia =
      window.matchMedia ||
      (() => ({
        matches: false,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }));
    window.scrollTo = () => {};
    Element.prototype.scrollIntoView =
      Element.prototype.scrollIntoView || (() => {});
    if (!window.ResizeObserver) {
      window.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
  });

  it.each(staticRoutes)(
    "route %s mounts without error boundary",
    async (route) => {
      const { container } = await renderRoute(route);
      expect(container).toBeTruthy();
      // The intentional /error-500 page also uses this phrase in body text.
      expect(
        screen.queryByRole("heading", {
          name: /^(something went wrong|unable to load page)$/i,
        }),
      ).not.toBeInTheDocument();
      if (route === "/error-500") {
        expect(
          await screen.findByRole(
            "heading",
            { name: "Server Error" },
            { timeout: 10000 },
          ),
        ).toBeInTheDocument();
      }
    },
    30000,
  );
});
