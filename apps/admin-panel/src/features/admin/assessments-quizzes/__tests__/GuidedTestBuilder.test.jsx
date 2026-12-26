import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GuidedTestBuilder, {
  computeSectionDurations,
} from "../GuidedTestBuilder";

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
    window.sessionStorage.clear();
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
        type: "mcq",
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
        totalQuestions: 2,
        totalMarks: 4,
        negativeMarking: 0,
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

  it("keeps the draft action disabled when the filtered bank is short and reports scanned rows", async () => {
    mock.get.mockResolvedValue(ok([{ id: 35, name: "Reasoning" }]));
    mount();
    await enterBlueprint("3");
    expect(
      screen.getByText(/Scanned 5 bank rows and couldn’t find enough/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save draft" }).disabled).toBe(
      true,
    );
    expect(mock.createTest).not.toHaveBeenCalled();
  });

  it("splits section duration evenly across sections with remainder to earliest sections", () => {
    expect(computeSectionDurations(60, 4)).toEqual([15, 15, 15, 15]);
    expect(computeSectionDurations(10, 3)).toEqual([4, 3, 3]);
    expect(computeSectionDurations(65, 4)).toEqual([17, 16, 16, 16]);
    expect(computeSectionDurations(2, 4)).toEqual([1, 1, 0, 0]);
    expect(computeSectionDurations(15, 1)).toEqual([15]);
  });

  it("sends split section durations, totalQuestions, totalMarks, and zero test negativeMarking when sections disagree", async () => {
    mock.get
      .mockResolvedValueOnce(
        ok([
          { id: 35, name: "Reasoning" },
          { id: 37, name: "Quant" },
        ]),
      )
      .mockRejectedValueOnce(notFound())
      .mockResolvedValueOnce(ok({ id: 70, status: "draft", sections: [] }))
      .mockResolvedValueOnce(
        ok({
          id: 70,
          status: "draft",
          sections: [
            { id: 101, name: "Reasoning" },
            { id: 102, name: "Quant" },
            { id: 103, name: "English" },
          ],
          questionCount: 3,
        }),
      );
    mock.getQuestions.mockImplementation(async ({ subjectId }) =>
      ok(
        subjectId === "35"
          ? [question(1, "f1"), question(3, "f3")]
          : [question(2, "f2")],
      ),
    );
    mock.createTest.mockResolvedValueOnce(ok({ id: 70, status: "draft" }));
    mock.post
      .mockResolvedValueOnce(ok({ id: 101 }))
      .mockResolvedValueOnce(ok({ id: 102 }))
      .mockResolvedValueOnce(ok({ id: 103 }));
    mock.attachTestQuestions
      .mockResolvedValueOnce(ok([{ question_id: 1 }]))
      .mockResolvedValueOnce(ok([{ question_id: 2 }]))
      .mockResolvedValueOnce(ok([{ question_id: 3 }]));

    mount();
    await screen.findByRole("option", { name: "CGL Tier II Series" });
    change("Test title", "Three section mock");
    change("Overall time (minutes)", "10");
    change("Test series", "32");
    change("Stage", "33");
    change("Catalog category", "34");
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));

    const s1 = within(screen.getByRole("group", { name: "Section 1" }));
    change("Section name", "Reasoning", s1);
    change("Subject", "35", s1);
    change("Questions", "1", s1);
    change("Marks / correct", "1.5", s1);
    change("Deduction / wrong", "0.25", s1);

    const s2 = within(screen.getByRole("group", { name: "Section 2" }));
    change("Section name", "Quant", s2);
    change("Subject", "37", s2);
    change("Questions", "1", s2);
    change("Marks / correct", "2.5", s2);
    change("Deduction / wrong", "0.5", s2);

    const s3 = within(screen.getByRole("group", { name: "Section 3" }));
    change("Section name", "English", s3);
    change("Subject", "35", s3);
    change("Questions", "1", s3);
    change("Marks / correct", "1", s3);
    change("Deduction / wrong", "0", s3);

    fireEvent.click(
      screen.getByRole("button", { name: "Build question preview" }),
    );
    await screen.findByText(/Reasoning: 1\/1 questions · \+1\.5 \/ −0\.25/);
    expect(mock.getQuestions).toHaveBeenCalledTimes(2);
    expect(
      screen.getByText(/Sections use different negative markings/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByLabelText("Live start");

    expect(mock.createTest).toHaveBeenCalledWith(
      expect.objectContaining({
        duration: 10,
        totalQuestions: 3,
        totalMarks: 5,
        negativeMarking: 0,
      }),
    );
    expect(mock.post).toHaveBeenNthCalledWith(
      1,
      "/test-builder/70/sections",
      expect.objectContaining({
        name: "Reasoning",
        duration: 4,
        marksPerQuestion: 1.5,
        negativeMarks: 0.25,
        totalMarks: 1.5,
      }),
    );
    expect(mock.post).toHaveBeenNthCalledWith(
      2,
      "/test-builder/70/sections",
      expect.objectContaining({
        name: "Quant",
        duration: 3,
        marksPerQuestion: 2.5,
        negativeMarks: 0.5,
        totalMarks: 2.5,
      }),
    );
    expect(mock.post).toHaveBeenNthCalledWith(
      3,
      "/test-builder/70/sections",
      expect.objectContaining({
        name: "English",
        duration: 3,
        marksPerQuestion: 1,
        negativeMarks: 0,
        totalMarks: 1,
      }),
    );
  });

  it("matches existing sections case-insensitively on retry and skips re-attaching already linked questions", async () => {
    const initialDraft = { id: 88, status: "draft", version: 1 };
    const existingDetail = {
      ...initialDraft,
      sections: [{ id: 201, name: "REASONING", questionCount: 2 }],
      questionCount: 2,
    };
    mock.get
      .mockResolvedValueOnce(ok([{ id: 35, name: "Reasoning" }]))
      .mockResolvedValueOnce(ok(initialDraft))
      .mockResolvedValueOnce(ok(existingDetail))
      .mockResolvedValueOnce(
        ok([
          { id: 41, section_id: 201 },
          { id: 44, section_id: 201 },
        ]),
      )
      .mockResolvedValueOnce(ok(existingDetail));

    mount();
    await enterBlueprint();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByLabelText("Live start");

    expect(mock.createTest).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
    expect(mock.attachTestQuestions).not.toHaveBeenCalled();
  });

  it("reads all canonical placements and attaches only missing IDs on a partial draft", async () => {
    const detail = {
      id: 88,
      status: "draft",
      version: 1,
      sections: [{ id: 201, name: "Reasoning" }],
      questionCount: 1,
    };
    mock.get
      .mockResolvedValueOnce(ok([{ id: 35, name: "Reasoning" }]))
      .mockResolvedValueOnce(ok(detail))
      .mockResolvedValueOnce(ok(detail))
      .mockResolvedValueOnce(
        ok([{ id: 41, section_id: 201, marks: 2, negative_marks: 0 }]),
      )
      .mockResolvedValueOnce(ok({ ...detail, questionCount: 2 }));
    mock.attachTestQuestions.mockResolvedValue(
      ok([{ question_id: 44, section_id: 201 }]),
    );
    mount();
    await enterBlueprint();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByLabelText("Live start");
    expect(mock.get).toHaveBeenCalledWith("/test-builder/88/questions");
    expect(mock.attachTestQuestions).toHaveBeenCalledWith("88", {
      questionIds: [44],
      sectionId: 201,
      marks: 2,
      negativeMarks: 0,
    });
    expect(mock.createTest).not.toHaveBeenCalled();
  });

  it("does not accept a recovered draft with matching counts but different question IDs", async () => {
    const detail = {
      id: 88,
      status: "draft",
      version: 1,
      sections: [{ id: 201, name: "Reasoning" }],
      questionCount: 2,
    };
    mock.get.mockImplementation(async (url) => {
      if (url === "/admin/subjects") return ok([{ id: 35, name: "Reasoning" }]);
      if (url === "/test-builder/88/questions")
        return ok([
          { id: 91, section_id: 201 },
          { id: 92, section_id: 201 },
        ]);
      return ok(detail);
    });
    mount();
    await enterBlueprint();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(/draft contains different question placements/i),
    ).toBeInTheDocument();
    expect(mock.attachTestQuestions).not.toHaveBeenCalled();
    expect(mock.post).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Live start")).not.toBeInTheDocument();
  });

  it("does not adopt reordered questions from a recovered draft", async () => {
    const detail = {
      id: 88,
      status: "draft",
      version: 1,
      sections: [{ id: 201, name: "Reasoning" }],
      questionCount: 2,
    };
    mock.get.mockImplementation(async (url) => {
      if (url === "/admin/subjects") return ok([{ id: 35, name: "Reasoning" }]);
      if (url === "/test-builder/88/questions")
        return ok([
          { id: 44, section_id: 201 },
          { id: 41, section_id: 201 },
        ]);
      return ok(detail);
    });
    mount();
    await enterBlueprint();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(
      await screen.findByText(/draft contains different question placements/i),
    ).toBeInTheDocument();
    expect(mock.attachTestQuestions).not.toHaveBeenCalled();
  });

  it("lets the user unlock and reschedule when live session verification fails", async () => {
    const firstDate = "2090-10-10T17:30";
    const firstIso = new Date(firstDate).toISOString();
    const secondDate = "2090-10-11T18:00";
    const secondIso = new Date(secondDate).toISOString();
    const initialDraft = { id: 99, status: "draft", version: 1 };
    const verified = {
      ...initialDraft,
      sections: [{ id: 301, name: "Reasoning" }],
      questionCount: 2,
    };
    mock.get
      .mockResolvedValueOnce(ok([{ id: 35, name: "Reasoning" }]))
      .mockRejectedValueOnce(notFound())
      .mockResolvedValueOnce(ok({ ...initialDraft, sections: [] }))
      .mockResolvedValueOnce(ok(verified))
      .mockResolvedValueOnce(ok(verified))
      .mockResolvedValueOnce(
        ok({
          ...verified,
          status: "scheduled",
          scheduledAt: firstIso,
          version: 2,
        }),
      );
    mock.post.mockResolvedValueOnce(ok({ id: 301 }));
    mock.createTest.mockResolvedValueOnce(ok(initialDraft));
    mock.attachTestQuestions.mockResolvedValueOnce(
      ok([{ question_id: 41 }, { question_id: 44 }]),
    );
    mock.updateTestLifecycle
      .mockResolvedValueOnce(ok({ id: 99, status: "in_review", version: 1 }))
      .mockResolvedValueOnce(
        ok({ id: 99, status: "scheduled", scheduledAt: firstIso, version: 2 }),
      )
      .mockResolvedValueOnce(ok({ id: 99, status: "in_review", version: 2 }))
      .mockResolvedValueOnce(
        ok({ id: 99, status: "scheduled", scheduledAt: secondIso, version: 3 }),
      );
    mock.getLiveTests.mockResolvedValueOnce(ok([])).mockResolvedValueOnce(
      ok([
        {
          id: 505,
          testId: 99,
          startTime: secondIso,
          isActive: true,
          isSyncedLiveTest: true,
        },
      ]),
    );

    mount();
    await enterBlueprint();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await screen.findByLabelText("Live start");

    change("Live start", firstDate);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I reviewed the questions/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm live schedule" }),
    );

    await screen.findByText(/Live Arena session could not be verified/);
    expect(screen.getByLabelText("Live start")).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Verify live session" }),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Unlock time to reschedule" }),
    );
    expect(screen.getByLabelText("Live start")).not.toBeDisabled();

    change("Live start", secondDate);
    fireEvent.click(
      screen.getByRole("checkbox", { name: /I reviewed the questions/ }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm live schedule" }),
    );

    await screen.findByText(/Live test #505 scheduled/);
    expect(mock.updateTestLifecycle).toHaveBeenNthCalledWith(3, "99", {
      status: "in_review",
      expectedVersion: 2,
    });
    expect(mock.updateTestLifecycle).toHaveBeenNthCalledWith(4, "99", {
      status: "scheduled",
      scheduledAt: secondIso,
      isLive: true,
      expectedVersion: 2,
    });
  });

  it("persists in-progress work in sessionStorage and clears it on Start over", async () => {
    mock.get.mockResolvedValue(ok([{ id: 35, name: "Reasoning" }]));
    const first = mount();
    await enterBlueprint();
    first.unmount();

    mount();
    await screen.findByText("Reasoning: 2/2 questions · +2 / −0");
    expect(await screen.findByLabelText("Test title")).toHaveValue(
      "Bank-based CGL mock",
    );

    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByLabelText("Test title")).toHaveValue("");
    expect(
      window.sessionStorage.getItem("trstprep.guidedTestBuilder.v1"),
    ).toBeNull();
  });
});
