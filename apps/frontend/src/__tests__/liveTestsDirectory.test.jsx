import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter } from "react-router-dom";
import LiveTests from "../pages/tests/LiveTests";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/websocket.js", () => ({ getSocket: () => null }));
vi.mock("../shared/components", () => ({
  AnimatedHero: () => null,
  Breadcrumb: () => null,
  TestCard: ({ test }) => <p>{test.title}</p>,
}));
vi.mock("../shared/lib/dataService.js", () => ({
  getExams: async () => [
    { title: "SSC CGL", slug: "ssc-cgl" },
    { title: "RRB NTPC", slug: "railways-ntpc" },
  ],
  api: {
    get: async (url) => ({
      data: {
        data: url.startsWith("/api/live-tests")
          ? [
              {
                id: "1",
                title: "Railway live mock",
                examName: "RRB NTPC",
                isLive: true,
              },
            ]
          : [],
      },
    }),
  },
}));

describe("Live Tests exam filter", () => {
  it("uses exam array results, dedupes roster labels, and filters by the displayed exam", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={client}>
        <HelmetProvider>
          <MemoryRouter>
            <LiveTests />
          </MemoryRouter>
        </HelmetProvider>
      </QueryClientProvider>,
    );
    const cgl = await screen.findByRole("option", { name: "SSC CGL" });
    expect(
      await screen.findAllByRole("option", { name: "RRB NTPC" }),
    ).toHaveLength(1);
    const exams = screen.getByRole("combobox", { name: "Exams" });
    fireEvent.change(exams, { target: { value: cgl.value } });
    expect(screen.queryByText("Railway live mock")).not.toBeInTheDocument();
    const ntpc = screen.getByRole("option", { name: "RRB NTPC" });
    fireEvent.change(exams, { target: { value: ntpc.value } });
    expect(screen.getAllByText("Railway live mock").length).toBeGreaterThan(0);
  });
});
