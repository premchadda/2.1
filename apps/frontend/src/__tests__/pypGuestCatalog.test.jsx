import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import axios from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import PypsLanding from "../pages/pyps/PypsLanding.jsx";
import { apiClient } from "../shared/lib/apiClient.js";
import { getPypCatalogResponse } from "../shared/lib/pypAPI.js";

vi.mock("../shared/components/SEO.jsx", () => ({ default: () => null }));
vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/components", () => ({
  AnimatedHero: ({ title, subtitle, children }) => (
    <section>
      <h1>{title}</h1>
      <p>{subtitle}</p>
      {children}
    </section>
  ),
}));

const categories = {
  success: true,
  data: [
    { id: 1, slug: "ssc", name: "SSC", paperCount: 276 },
    { id: 2, slug: "railways", name: "Railway", paperCount: 144 },
  ],
  totalPapers: 420,
  totalAttemptsFormatted: "0",
};

const examList = (title, slug, paperCount) => ({
  success: true,
  data: [{ id: slug, slug, title, paperCount }],
});

const examData = (total, title = "Sample paper") => ({
  success: true,
  data: {
    exam: { id: 5, slug: "ssc-cgl", title: "SSC CGL" },
    total,
    totalFormatted: "0",
    availableYears: total ? [2026] : [],
    availableTiers: [],
    availableTestCategories: [],
    yearGroups: total
      ? [
          {
            year: "2026",
            total,
            count: total,
            papers: [{ id: 1, title, seriesId: 1, pyqYear: 2026 }],
          },
        ]
      : [],
  },
  pagination: { totalPages: total ? 1 : 0 },
});

const ok = (config, data) => ({
  config,
  status: 200,
  statusText: "OK",
  headers: {},
  data,
});

const open = (path = "/pyps") =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/pyps" element={<PypsLanding />} />
          <Route path="/pyps/:examCategory" element={<PypsLanding />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

const originalAdapter = apiClient.defaults.adapter;
afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  apiClient.resetAuthState();
});

describe("public PYP catalog guest bootstrap", () => {
  it("recovers a genuine auth-generation cancellation with one fresh request, not the discarded payload", async () => {
    let categoryRequests = 0;
    apiClient.defaults.adapter = async (config) => {
      if (config.url === "/api/pyps/categories") {
        categoryRequests += 1;
        if (categoryRequests === 1) {
          // Mirrors the AuthProvider's /auth/me 401 teardown while the first
          // successful public request is still in the transport.
          apiClient.resetAuthState();
          return ok(config, { ...categories, totalPapers: 999 });
        }
        return ok(config, categories);
      }
      return ok(config, examList("SSC CGL", "ssc-cgl", 276));
    };

    open("/pyps/ssc");
    expect(await screen.findByText("420 Papers")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "SSC CGL" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("999 Papers")).not.toBeInTheDocument();
    expect(categoryRequests).toBe(2);
  });

  it("does not retry a protected path or an ordinary aborted public request", async () => {
    const controller = new AbortController();
    const get = vi.fn().mockImplementation(() => {
      controller.abort();
      return Promise.reject(
        new axios.CanceledError("Session changed — request canceled"),
      );
    });
    const client = { get };
    await expect(
      getPypCatalogResponse("/api/users/profile", {}, client),
    ).rejects.toThrow("Not a public PYP");
    expect(get).not.toHaveBeenCalled();
    await expect(
      getPypCatalogResponse(
        "/api/pyps/categories",
        { signal: controller.signal },
        client,
      ),
    ).rejects.toMatchObject({ code: "ERR_CANCELED" });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("stops after a second reset and distinguishes a network failure from a real empty catalog", async () => {
    let categoryRequests = 0;
    let shouldReset = true;
    apiClient.defaults.adapter = async (config) => {
      categoryRequests += 1;
      if (shouldReset) apiClient.resetAuthState();
      return ok(config, { success: true, data: [], totalPapers: 0 });
    };
    open("/pyps");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "could not be loaded",
    );
    expect(categoryRequests).toBe(2);
    expect(
      screen.queryByText("No categories with PYPs yet"),
    ).not.toBeInTheDocument();

    shouldReset = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("0 Papers")).toBeInTheDocument();
    expect(screen.getByText("No categories with PYPs yet")).toBeInTheDocument();
    expect(categoryRequests).toBe(3);
  });

  it("never labels old exams as a newly selected category while its response is pending or failed", async () => {
    let rejectRailway;
    apiClient.defaults.adapter = async (config) => {
      if (config.url === "/api/pyps/categories") return ok(config, categories);
      if (config.url === "/api/pyps/categories/railways/exams") {
        return new Promise((_resolve, reject) => {
          rejectRailway = reject;
        });
      }
      return ok(config, examList("SSC CGL", "ssc-cgl", 276));
    };
    open("/pyps/ssc");
    expect(
      await screen.findByRole("heading", { name: "SSC CGL" }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("link", { name: /Railway/ }));
    await waitFor(() => expect(rejectRailway).toBeTypeOf("function"));
    expect(
      screen.queryByRole("heading", { name: "SSC CGL" }),
    ).not.toBeInTheDocument();
    await act(async () => rejectRailway(new Error("offline")));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Exams could not be loaded",
    );
    expect(screen.queryByText("No Exams Found")).not.toBeInTheDocument();
    expect(screen.getByText("420 Papers")).toBeInTheDocument();
  });

  it("updates the exam count from its filtered server response, preserving a true zero and no stale rows", async () => {
    let searchResponse;
    apiClient.defaults.adapter = async (config) => {
      if (config.url === "/api/pyps/categories") return ok(config, categories);
      if (config.url.endsWith("/insights")) return ok(config, { data: null });
      if (config.url.includes("q=missing")) {
        return new Promise((resolve) => {
          searchResponse = () => resolve(ok(config, examData(0)));
        });
      }
      return ok(config, examData(1));
    };
    open("/pyps/ssc-cgl");
    expect(
      await screen.findByText("1 Paper", { exact: true }),
    ).toBeInTheDocument();
    expect(await screen.findByText("Sample paper")).toBeInTheDocument();
    // Exercises the previously broken one-page pagination branch too.
    expect(
      screen.getByText("Showing all", { exact: false }),
    ).toBeInTheDocument();

    const inputs = screen
      .getAllByRole("textbox")
      .filter((el) => /search/i.test(el.getAttribute("placeholder") || ""));
    expect(inputs.length).toBeGreaterThan(0);
    await userEvent.type(inputs[0], "missing");
    await waitFor(() => expect(searchResponse).toBeTypeOf("function"));
    expect(screen.queryByText("Sample paper")).not.toBeInTheDocument();
    expect(screen.getByText("Updating count…")).toBeInTheDocument();
    await act(async () => searchResponse());
    expect(await screen.findByText("No Papers Found")).toBeInTheDocument();
    expect(screen.getByText("0 Papers")).toBeInTheDocument();
    expect(screen.queryByText("Sample paper")).not.toBeInTheDocument();
  });
});
