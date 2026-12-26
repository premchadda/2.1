import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  MemoryRouter,
  Outlet,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  delete: vi.fn(),
  getStages: vi.fn(),
  createStage: vi.fn(),
  updateStage: vi.fn(),
  deleteStage: vi.fn(),
  getTestSeries: vi.fn(),
  updateTestSeries: vi.fn(),
  createSection: vi.fn(),
  updateSection: vi.fn(),
  deleteSection: vi.fn(),
  confirmOnce: vi.fn(),
  toast: Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("react-hot-toast", () => ({
  default: mocks.toast,
  toast: mocks.toast,
}));

vi.mock("../../../../shared/components/common/ConfirmModal", () => ({
  GlobalConfirmHost: () => null,
  confirmOnce: (...args) => mocks.confirmOnce(...args),
}));

vi.mock("../../../../shared/providers/AuthContext", () => ({
  useAuth: () => ({
    user: { id: 1, role: "admin", isSuperAdmin: true, permissions: ["*"] },
    loading: false,
    authResolved: true,
    logout: vi.fn(),
  }),
}));

vi.mock("../../../../shared/hooks/useExamCategories", () => ({
  useExamCategories: () => ({
    categories: [{ id: 1, categoryId: "ssc", label: "SSC", icon: "📋" }],
    examInfo: [
      { id: 10, examId: "ssc-cgl", title: "SSC CGL", categoryId: "ssc" },
    ],
    exams: [],
    loading: false,
  }),
}));

vi.mock("../../../../shared/components/common/AuditHistoryButton", () => ({
  default: () => null,
}));

vi.mock("../../../../shared/components/common/RecordHistoryDrawer", () => ({
  default: ({ children }) => <div>{children}</div>,
}));

vi.mock("../../../../shared/components/AdminLayout", () => ({
  default: function MockAdminLayout() {
    const loc = useLocation();
    return (
      <div>
        <div data-testid="app-location">
          {loc.pathname}
          {loc.search}
        </div>
        <Outlet />
      </div>
    );
  },
}));

vi.mock("../../../../shared/lib/dataService", () => {
  const client = {
    get: (...args) => mocks.get(...args),
    post: (...args) => mocks.post(...args),
    put: (...args) => mocks.put(...args),
    delete: (...args) => mocks.delete(...args),
  };
  return {
    apiClient: client,
    adminAPI: {
      apiClient: client,
      getStages: (...args) => mocks.getStages(...args),
      createStage: (...args) => mocks.createStage(...args),
      updateStage: (...args) => mocks.updateStage(...args),
      deleteStage: (...args) => mocks.deleteStage(...args),
      getTestSeries: (...args) => mocks.getTestSeries(...args),
      updateTestSeries: (...args) => mocks.updateTestSeries(...args),
      createSection: (...args) => mocks.createSection(...args),
      updateSection: (...args) => mocks.updateSection(...args),
      deleteSection: (...args) => mocks.deleteSection(...args),
    },
  };
});

import App from "../../../../App";
import StagesManager from "../StagesManager";
import StageConfiguration from "../StageConfiguration";
import {
  getNavItemByPath,
  getSearchNavItems,
} from "../../../../shared/config/adminNavConfig";

function LocationEcho() {
  const loc = useLocation();
  return (
    <div data-testid="location-echo">
      {loc.pathname}
      {loc.search}
    </div>
  );
}

const sampleStages = [
  {
    id: 5,
    name: "Tier 1",
    slug: "tier-1",
    description: "Preliminary stage",
    order: 1,
    examIds: [10],
    testCount: 12,
    categoryCount: 3,
    seriesCount: 2,
    isActive: true,
  },
];

const sampleConfig = {
  stage: {
    id: 5,
    name: "Tier 1",
    slug: "tier-1",
    description: "Preliminary stage",
    exam_ids: [10],
    is_active: true,
  },
  exams: [{ id: 10, title: "SSC CGL", exam_pattern: {} }],
  series: [{ id: 100, title: "SSC CGL 2026 Series", stages: [5] }],
  categories: [
    {
      id: 20,
      name: "Full Mock",
      parent_id: null,
      series_ids: [100],
      available_for_stage: true,
    },
  ],
  sections: [
    {
      id: 301,
      name: "Quantitative Aptitude",
      path: "Quantitative Aptitude",
      component_level: "section",
      test_series_id: 100,
      time_limit: 1800,
      marks_per_question: 2,
      negative_marks: 0.5,
      display_order: 1,
      is_active: true,
    },
  ],
  tests: {
    total: 12,
    active: 10,
    bySeries: { 100: { total: 12, active: 10 } },
  },
  syllabus: [],
  syllabi: [],
  versions: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.confirmOnce.mockResolvedValue(true);
  mocks.getStages.mockResolvedValue({
    data: { success: true, data: sampleStages },
  });
  mocks.getTestSeries.mockResolvedValue({
    data: {
      success: true,
      data: [
        { id: 100, title: "SSC CGL 2026 Series", stages: [5] },
        { id: 101, title: "SSC CGL Tier-2 Series", stages: [6] },
      ],
    },
  });
  mocks.get.mockImplementation((url) => {
    if (url.includes("/admin/stages/5/config")) {
      return Promise.resolve({ data: { success: true, data: sampleConfig } });
    }
    if (url.includes("/admin/test-categories/templates")) {
      return Promise.resolve({ data: { success: true, data: [] } });
    }
    return Promise.resolve({ data: { success: true, data: [] } });
  });
  mocks.updateStage.mockResolvedValue({ data: { success: true, data: {} } });
  mocks.updateTestSeries.mockResolvedValue({
    data: { success: true, data: {} },
  });
  mocks.createSection.mockResolvedValue({ data: { success: true, data: {} } });
  mocks.updateSection.mockResolvedValue({ data: { success: true, data: {} } });
  mocks.deleteSection.mockResolvedValue({ data: { success: true } });
});

afterEach(() => {
  cleanup();
});

describe("Stage navigation consolidation", () => {
  it("groups Stages and Stage Configuration into one Stage Manager workspace", () => {
    const stagesItem = getNavItemByPath("/admin/stages");
    const configItem = getNavItemByPath("/admin/stage-configuration");
    const deepConfigItem = getNavItemByPath("/admin/stage-configuration/5");

    expect(stagesItem?.id).toBe("stages");
    expect(stagesItem?.name).toBe("Stage Manager");
    expect(stagesItem?.category).toBe("Exams & Categories");
    expect(configItem?.id).toBe("stages");
    expect(deepConfigItem?.id).toBe("stages");
    expect(stagesItem?.views.map((v) => v.id)).toEqual([
      "stages",
      "stage-configuration",
    ]);

    const searchIds = getSearchNavItems().map((entry) => entry.id);
    expect(searchIds).toContain("stages");
    expect(searchIds).toContain("stage-configuration");
    expect(searchIds).toContain("exam-seasons");
  });
});

describe("StagesManager delegation", () => {
  it("deep-links stage cards and pills to StageConfiguration without competing series/category editors", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/stages"]}>
        <StagesManager />
      </MemoryRouter>,
    );

    await screen.findByText("Tier 1");
    expect(
      screen.queryByRole("button", { name: /Test Series Relations/i }),
    ).not.toBeInTheDocument();

    const configureLink = screen.getByRole("link", {
      name: "Configure Tier 1",
    });
    expect(configureLink).toHaveAttribute(
      "href",
      "/admin/stage-configuration?stageId=5",
    );

    const seriesPill = screen.getByRole("link", {
      name: "View 2 linked series for Tier 1",
    });
    expect(seriesPill).toHaveAttribute(
      "href",
      "/admin/stage-configuration?stageId=5&tab=series",
    );

    fireEvent.click(screen.getByRole("button", { name: "Edit Tier 1" }));
    expect(
      screen.queryByRole("button", { name: /Test Categories/i }),
    ).not.toBeInTheDocument();
    const configLinks = screen.getAllByRole("link", {
      name: "Stage Configuration",
    });
    expect(
      configLinks.some(
        (link) =>
          link.getAttribute("href") === "/admin/stage-configuration?stageId=5",
      ),
    ).toBe(true);

    fireEvent.click(screen.getAllByRole("button", { name: "Update Stage" })[0]);
    await waitFor(() =>
      expect(mocks.updateStage).toHaveBeenCalledWith(
        5,
        expect.not.objectContaining({ categoryIds: expect.anything() }),
      ),
    );
  });

  it("redirects legacy ?tab=series URLs to StageConfiguration", () => {
    render(
      <MemoryRouter initialEntries={["/admin/stages?tab=series&stageId=5"]}>
        <Routes>
          <Route path="/admin/stages" element={<StagesManager />} />
          <Route path="/admin/stage-configuration" element={<LocationEcho />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId("location-echo")).toHaveTextContent(
      "/admin/stage-configuration?stageId=5&tab=series",
    );
  });
});

describe("StageConfiguration authoritative workspace", () => {
  it("links and unlinks test series on the Series & Categories tab", async () => {
    render(
      <MemoryRouter
        initialEntries={["/admin/stage-configuration/5?tab=series"]}
      >
        <Routes>
          <Route
            path="/admin/stage-configuration/:stageId"
            element={<StageConfiguration />}
          />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByText("SSC CGL 2026 Series");

    fireEvent.change(
      screen.getByRole("combobox", { name: "Link test series" }),
      {
        target: { value: "101" },
      },
    );
    fireEvent.click(screen.getByRole("button", { name: "Link series" }));

    await waitFor(() =>
      expect(mocks.updateTestSeries).toHaveBeenCalledWith(101, {
        stages: [6, 5],
      }),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Unlink SSC CGL 2026 Series from stage",
      }),
    );

    await waitFor(() =>
      expect(mocks.updateTestSeries).toHaveBeenCalledWith(100, {
        stages: [],
      }),
    );
  });

  it("creates, edits, and deletes sections on the Sections tab", async () => {
    render(
      <MemoryRouter
        initialEntries={["/admin/stage-configuration?stageId=5&tab=sections"]}
      >
        <StageConfiguration />
      </MemoryRouter>,
    );

    await screen.findByText("Quantitative Aptitude");

    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    fireEvent.change(screen.getByLabelText("Section Name"), {
      target: { value: "English Comprehension" },
    });
    fireEvent.change(screen.getByLabelText("Time Limit (min)"), {
      target: { value: "20" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create section" }));

    await waitFor(() =>
      expect(mocks.createSection).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "English Comprehension",
          stage_id: 5,
          time_limit: 1200,
          duration: 20,
        }),
      ),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Edit section Quantitative Aptitude",
      }),
    );
    fireEvent.change(screen.getByLabelText("Section Name"), {
      target: { value: "Quant Revised" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Update section" }));

    await waitFor(() =>
      expect(mocks.updateSection).toHaveBeenCalledWith(
        301,
        expect.objectContaining({
          name: "Quant Revised",
          stage_id: 5,
        }),
      ),
    );

    fireEvent.click(
      screen.getByRole("button", {
        name: "Delete section Quantitative Aptitude",
      }),
    );

    await waitFor(() => expect(mocks.deleteSection).toHaveBeenCalledWith(301));
  });

  it("edits stage metadata inline on the Overview tab", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/stage-configuration?stageId=5"]}>
        <StageConfiguration />
      </MemoryRouter>,
    );

    await screen.findByText("Preliminary stage");
    fireEvent.click(screen.getByRole("button", { name: "Edit stage info" }));

    fireEvent.change(screen.getByLabelText("Stage Name"), {
      target: { value: "Tier 1 Prelims" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save details" }));

    await waitFor(() =>
      expect(mocks.updateStage).toHaveBeenCalledWith("5", {
        name: "Tier 1 Prelims",
        description: "Preliminary stage",
        isActive: true,
      }),
    );
  });
});

describe("App.jsx stage legacy URL redirects", () => {
  it("redirects /admin/stages/:stageId and /admin/stage-config to StageConfiguration preserving query params", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/stages/5?tab=sections"]}>
        <App />
      </MemoryRouter>,
    );

    await screen.findByText("Quantitative Aptitude");
    expect(screen.getByTestId("app-location")).toHaveTextContent(
      "/admin/stage-configuration?tab=sections&stageId=5",
    );

    cleanup();

    render(
      <MemoryRouter
        initialEntries={["/admin/stage-config?stageId=5&tab=series"]}
      >
        <App />
      </MemoryRouter>,
    );

    await screen.findByText("SSC CGL 2026 Series");
    expect(screen.getByTestId("app-location")).toHaveTextContent(
      "/admin/stage-configuration?stageId=5&tab=series",
    );
  });
  it("only requests the catalogue and category templates after opening the relevant tab", async () => {
    render(
      <MemoryRouter initialEntries={["/admin/stage-configuration?stageId=5"]}>
        <StageConfiguration />
      </MemoryRouter>,
    );
    await screen.findByText("SSC CGL 2026 Series");
    expect(mocks.getTestSeries).not.toHaveBeenCalled();
    expect(mocks.get).not.toHaveBeenCalledWith(
      "/admin/test-categories/templates",
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Series & Categories" }),
    );
    await waitFor(() => expect(mocks.getTestSeries).toHaveBeenCalledTimes(1));
    expect(mocks.get).toHaveBeenCalledWith("/admin/test-categories/templates");
    expect(
      await screen.findByRole("combobox", { name: "Link test series" }),
    ).toBeInTheDocument();
  });
});
