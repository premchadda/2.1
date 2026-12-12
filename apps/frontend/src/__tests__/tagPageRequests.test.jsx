import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import TagPage from "../pages/public/TagPage";
import { apiClient, getTests } from "../shared/lib/dataService";
import { testsAPI } from "../shared/lib/testsAPI";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));
vi.mock("../shared/lib/dataService", () => ({
  apiClient: { get: vi.fn() },
  getTests: vi.fn(),
  getTestSeries: vi.fn().mockResolvedValue([]),
}));
vi.mock("../shared/lib/testsAPI", () => ({
  testsAPI: { getByTag: vi.fn() },
}));
vi.mock("../shared/components", () => ({
  TestCard: ({ test }) => <span>{test.title}</span>,
  AnimatedHero: () => null,
  SEO: () => null,
}));
vi.mock("../shared/components/common/Breadcrumb", () => ({
  default: () => null,
}));

async function renderTag() {
  render(
    <MemoryRouter>
      <TagPage tagProp="quizzes" />
    </MemoryRouter>,
  );
  await waitFor(() =>
    expect(testsAPI.getByTag).toHaveBeenCalledWith("quizzes"),
  );
}

describe("Tag page only reads the full catalog when needed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiClient.get.mockResolvedValue({ data: null });
  });

  it("does not request the broad catalog when the focused result has tests", async () => {
    testsAPI.getByTag.mockResolvedValueOnce({
      data: { data: [{ id: 1, title: "Focused quiz", type: "quiz" }] },
    });

    await renderTag();

    expect(await screen.findByText("Focused quiz")).toBeInTheDocument();
    expect(getTests).not.toHaveBeenCalled();
  });

  it.each(["empty", "failed"])(
    "retains the legacy fallback for %s results",
    async (state) => {
      if (state === "empty")
        testsAPI.getByTag.mockResolvedValueOnce({ data: { data: [] } });
      else testsAPI.getByTag.mockRejectedValueOnce(new Error("Offline"));
      getTests.mockResolvedValueOnce([
        { id: 2, title: "Fallback quiz", type: "quiz" },
      ]);

      await renderTag();

      expect(await screen.findByText("Fallback quiz")).toBeInTheDocument();
      expect(getTests).toHaveBeenCalledTimes(1);
    },
  );
});
