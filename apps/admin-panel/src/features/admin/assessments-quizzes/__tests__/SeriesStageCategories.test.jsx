import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SeriesStageCategories from "../components/SeriesStageCategories.jsx";

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  adminAPI: { apiClient: { get, put } },
}));

describe("Series stage category configuration", () => {
  beforeEach(() => {
    get.mockReset();
    put.mockReset();
  });

  it("loads and saves an isolated stage assignment without replacing the catalog label", async () => {
    get.mockImplementation(async (url, options) => ({
      data: {
        data: url.endsWith("/scoped")
          ? options.params.stageId === "4"
            ? [
                {
                  id: 12,
                  name: "Existing local name",
                  local_label: "Existing local name",
                  parent_id: null,
                  is_visible: false,
                  sort_order: 7,
                },
              ]
            : []
          : [{ id: 12, name: "Catalog category" }],
      },
    }));
    put.mockResolvedValue({ data: { success: true } });
    render(
      <SeriesStageCategories
        seriesId={20}
        stages={[
          { id: 4, name: "Tier 1" },
          { id: 5, name: "Tier 2" },
        ]}
        onClose={vi.fn()}
      />,
    );

    await screen.findByRole("option", { name: "Catalog category (assigned)" });
    fireEvent.change(screen.getByLabelText("Category"), {
      target: { value: "12" },
    });
    expect(screen.getByLabelText("Label for this stage").value).toBe(
      "Existing local name",
    );
    expect(screen.getByLabelText("Available in this stage").checked).toBe(
      false,
    );

    fireEvent.change(screen.getByLabelText("Stage"), {
      target: { value: "5" },
    });
    await screen.findByRole("option", { name: "Catalog category" });
    fireEvent.change(screen.getByLabelText("Category"), {
      target: { value: "12" },
    });
    expect(screen.getByLabelText("Label for this stage").value).toBe("");
    fireEvent.change(screen.getByLabelText("Label for this stage"), {
      target: { value: "Mains practice" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Save stage category" }),
    );

    await waitFor(() =>
      expect(put).toHaveBeenCalledWith("/admin/test-categories/12/scoped", {
        seriesId: 20,
        stageId: 5,
        localLabel: "Mains practice",
        parentCategoryId: null,
        isVisible: true,
        sortOrder: 0,
      }),
    );
    expect(get).toHaveBeenCalledWith(
      "/admin/test-categories/scoped",
      expect.objectContaining({
        params: { seriesId: 20, stageId: "4" },
      }),
    );
  });
});
