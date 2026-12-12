import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("../../../shared/lib/dataService", () => ({
  apiClient: { get },
  adminAPI: {
    getTestCategories: (params, config) =>
      get("/admin/test-categories", { params, ...config }),
  },
}));
vi.mock("../../../shared/hooks/useStages", () => ({
  useStages: () => ({ stages: [], loading: false }),
}));
vi.mock("../../../shared/components/common/ImportExportPanel", () => ({
  ImportAction: () => null,
  default: () => null,
}));
vi.mock("recharts", () =>
  Object.fromEntries(
    [
      "BarChart",
      "Bar",
      "XAxis",
      "YAxis",
      "CartesianGrid",
      "Tooltip",
      "ResponsiveContainer",
      "Line",
      "AreaChart",
      "Area",
      "Legend",
    ].map((name) => [name, () => null]),
  ),
);

import DeepAnalytics from "../analytics-insights/DeepAnalytics";
import CategoriesManager from "../exams-categories/CategoriesManager";
import { useTestCategories } from "../../../shared/hooks/useTestCategories";

const ok = (data = []) => ({ data: { success: true, data } });

beforeEach(() => {
  get.mockReset().mockResolvedValue(ok([]));
});
afterEach(cleanup);

describe("Admin loading optimization", () => {
  it("starts all four category lookups concurrently and aborts the load when leaving", async () => {
    get.mockReturnValue(new Promise(() => {}));
    const view = render(<CategoriesManager />);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      "/admin/test-categories",
      "/admin/exam-categories",
      "/admin/test-series",
      "/admin/tests",
    ]);
    const signal = get.mock.calls[0][1].signal;
    expect(signal.aborted).toBe(false);
    expect(get.mock.calls.every(([, config]) => config.signal === signal)).toBe(
      true,
    );
    view.unmount();
    expect(signal.aborted).toBe(true);
  });

  it("loads category names without a redundant roots request on opt-out", async () => {
    get.mockResolvedValue(ok([{ id: 1, name: "SSC" }]));
    const { result } = renderHook(() =>
      useTestCategories({ preloadRoots: false }),
    );
    await waitFor(() =>
      expect(result.current.getRootCategoryNames()).toEqual(["SSC"]),
    );
    expect(get.mock.calls.map(([path]) => path)).toEqual(["/test-categories"]);
  });

  it("cohort and engagement filters each reload only their own dataset", async () => {
    render(<DeepAnalytics />);
    await screen.findByRole("button", { name: "Cohort Retention" });
    expect(get).toHaveBeenCalledTimes(4);
    get.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Cohort Retention" }));
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(get.mock.calls[0][0]).toBe("/admin/analytics/cohort");
    expect(get.mock.calls[0][1].params).toEqual({
      period: "weekly",
      months: 6,
    });
    get.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Telemetry & DAU" }));
    fireEvent.click(screen.getByRole("button", { name: "7D" }));
    await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
    expect(get.mock.calls[0][0]).toBe(
      "/admin/analytics/engagement?range=7d&granularity=daily",
    );
  });

  it("cancels superseded cohort requests and still refreshes all datasets on demand", async () => {
    render(<DeepAnalytics />);
    await screen.findByRole("button", { name: "Cohort Retention" });
    fireEvent.click(screen.getByRole("button", { name: "Cohort Retention" }));
    get.mockClear();
    get.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Weekly" }));
    const signal = get.mock.calls[0][1].signal;
    fireEvent.click(screen.getByRole("button", { name: "Monthly" }));
    expect(signal.aborted).toBe(true);
    const refresh = screen.getByTitle("Refresh Analytics");
    await waitFor(() => expect(refresh).not.toBeDisabled());
    get.mockClear();
    fireEvent.click(refresh);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(4));
  });
});
