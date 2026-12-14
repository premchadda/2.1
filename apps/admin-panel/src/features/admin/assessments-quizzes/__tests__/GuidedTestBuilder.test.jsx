import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuidedTestBuilder from "../GuidedTestBuilder";

const mock = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  getStages: vi.fn(),
  getTestSeries: vi.fn(),
  getTestCategories: vi.fn(),
  getQuestions: vi.fn(),
  createTest: vi.fn(),
  attachTestQuestions: vi.fn(),
  updateTestLifecycle: vi.fn(),
  getLiveTests: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService", () => ({
  apiClient: { get: mock.get, post: mock.post },
  adminAPI: mock,
}));
const ok = (data) => ({ data: { success: true, data } });
const question = (id, family_id, extra = {}) => ({
  id,
  family_id,
  question_type: "mcq",
  question_text: `Question stem ${id}`,
  options: ["Choice 1", "Choice 2"],
  correct_option: 1,
  ...extra,
});
const notFound = () =>
  Object.assign(new Error("Not found"), { response: { status: 404 } });
function mount(url = "/admin/ai-test-builder", permissions = {}) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[url]}>
        <GuidedTestBuilder {...permissions} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
function change(label, value, scope = screen) {
  fireEvent.change(scope.getByLabelText(label), { target: { value } });
}

async function enterBlueprint(count = "2") {
  await screen.findByRole("option", { name: "CGL Tier II Series" });
  change("Test title", "Bank-based CGL mock");
  change("Overall time (minutes)", "15");
  change("Test series", "32");
  change("Stage", "33");
  expect(screen.queryByRole("option", { name: "Full Paper PYPs" })).toBeNull();
  change("Catalog category", "34");
  const section = within(screen.getByRole("group", { name: "Section 1" }));
  change("Section name", "Reasoning", section);
  change("Subject", "35", section);
  change("Questions", count, section);
  change("Marks / correct", "2", section);
  change("Deduction / wrong", "0", section);
  fireEvent.click(
    screen.getByRole("button", { name: "Build question preview" }),
  );
  await screen.findByText(
    `Reasoning: ${Math.min(Number(count), 2)}/${count} questions · +2 / −0`,
  );
}

describe("AI Test Builder workflow", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mock.getTestSeries.mockResolvedValue(
      ok([{ id: 32, name: "CGL Tier II Series", examId: 31, stageIds: [33] }]),
    );
    mock.getStages.mockResolvedValue(ok([{ id: 33, name: "Tier II" }]));
    mock.getTestCategories.mockResolvedValue(
      ok([
        { id: 34, name: "Mock Tests", slug: "mock-tests" },
        { id: 36, name: "Full Paper PYPs", slug: "pyp" },
      ]),
    );
    mock.getQuestions.mockResolvedValue(
      ok([
        question(41, "family-1"),
        question(42, "family-1"),
        question(43, "family-3", { correct_option: 3 }),
        question(44, "family-4"),
        question(45, "family-5", { passage_id: 8 }),
      ]),
    );
  });

  it("uses actual bank IDs, saves a draft before review, and verifies the future live session", async () => {
    const date = "2090-10-10T17:30";
    const startTime = new Date(date).toISOString();
    const initialDraft = { id: 67, status: "draft", version: 1 };
    const reviewed = { id: 67, status: "in_review", version: 1 };
    const scheduled = { id: 67, status: "scheduled", scheduledAt: startTime };
    const verified = {
      ...initialDraft,
      sections: [{ id: 91, name: "Reasoning" }],
      questionCount: 2,
    };
    mock.get
      .mockResolvedValueOnce(ok([{ id: 35, name: "Reasoning" }]))
      .mockRejectedValueOnce(notFound())
      .mockResolvedValueOnce(ok({ ...initialDraft, sections: [] }))
      .mockResolvedValueOnce(ok(verified))
      .mockResolvedValueOnce(ok(verified));
    mock.post
      .mockResolvedValueOnce(
        ok({ advice: "Review question families before scheduling." }),
      )
      .mockResolvedValueOnce(ok({ id: 91 }));
    mock.createTest.mockResolvedValueOnce(ok(initialDraft));
    mock.attachTestQuestions.mockResolvedValueOnce(
      ok([{ question_id: 41 }, { question_id: 44 }]),
    );
    mock.updateTestLifecycle
      .mockResolvedValueOnce(ok(reviewed))
      .mockResolvedValueOnce(ok(scheduled));
    mock.getLiveTests.mockResolvedValueOnce(
      ok([
        {
          id: 102,
          testId: 67,
          startTime,
          isActive: true,
          isSyncedLiveTest: true,
        },
      ]),
    );

    mount("/admin/ai-test-builder?subjectId=35&topicId=26");
    await enterBlueprint();
    expect(mock.getQuestions).toHaveBeenCalledWith(
      expect.objectContaining({
        subjectId: "35",
        topicId: "26",
        includeFamily: "true",
        status: "active",
      }),
    );
    expect(mock.createTest).not.toHaveBeenCalled();
    expect(mock.updateTestLifecycle).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Ask AI to review coverage" }),
    );
    await screen.findByText("Review question families before scheduling.");
    expect(mock.post).toHaveBeenNthCalledWith(
      1,
      "/test-builder/blueprint-advice",
      {
        format: "topic",
        sections: [{ requested: 2, selected: 2 }],
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByLabelText("Live start");
    expect(mock.createTest).toHaveBeenCalledWith(
      expect.objectContaining({
        testSeriesId: "32",
        stageId: "33",
        testCategoryId: "34",
        status: "draft",
        isLive: false,
        type: "mock-tests",
      }),
    );
    expect(mock.attachTestQuestions).toHaveBeenCalledWith("67", {
      questionIds: [41, 44],
      sectionId: 91,
      marks: 2,
      negativeMarks: 0,
    });
    expect(mock.updateTestLifecycle).not.toHaveBeenCalled();

    change("Live start", date);
    expect(
      screen.getByRole("button", { name: "Confirm live schedule" }).disabled,
    ).toBe(true);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I reviewed the questions/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm live schedule" }),
    );
    await screen.findByText(/Live test #102 scheduled/);
    expect(mock.updateTestLifecycle).toHaveBeenNthCalledWith(1, "67", {
      status: "in_review",
      expectedVersion: 1,
    });
    expect(mock.updateTestLifecycle).toHaveBeenNthCalledWith(2, "67", {
      status: "scheduled",
      scheduledAt: startTime,
      isLive: true,
      expectedVersion: 1,
    });
    expect(mock.getLiveTests).toHaveBeenCalledWith({ testId: "67", limit: 10 });
  });

  it("lets read-only editors preview without offering draft writes or AI requests", async () => {
    mock.get.mockResolvedValue(ok([{ id: 35, name: "Reasoning" }]));
    mount(undefined, { canCreate: false, canSchedule: false });
    await enterBlueprint();
    expect(screen.getByRole("button", { name: "Save draft" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Ask AI to review coverage" }),
    ).toBeDisabled();
    expect(mock.createTest).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
  });

  it("keeps the draft action disabled when the filtered bank is short", async () => {
    mock.get.mockResolvedValue(ok([{ id: 35, name: "Reasoning" }]));
    mount();
    await enterBlueprint("3");
    expect(screen.getByRole("button", { name: "Save draft" }).disabled).toBe(
      true,
    );
    expect(mock.createTest).not.toHaveBeenCalled();
  });
});
