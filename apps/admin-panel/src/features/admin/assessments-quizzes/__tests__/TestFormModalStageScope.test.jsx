import { useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import TestFormModal from "../components/TestFormModal";

const SERIES_A = { id: 1, title: "Series A", examId: "exam-1", stages: [11] };
const SERIES_B = { id: 2, title: "Series B", examId: "exam-2", stages: [21] };
const SERIES_NO_STAGES = { id: 3, title: "Series C", examId: "exam-1" };

const STAGES = [
  { id: 11, name: "Tier 1", examIds: ["exam-1"] },
  { id: 21, name: "Mains", examIds: ["exam-2"] },
  { id: 31, name: "Unrelated", examIds: ["exam-3"] },
];

const BASE_FORM = {
  title: "Mock Test",
  description: "",
  slug: "mock-test",
  testSeriesId: "1",
  stageId: "11",
  testCategoryId: "",
  subCategoryLevel1: "",
  subCategoryLevel2: "",
  subCategoryLevel3: "",
  subCategoryLevel4: "",
  type: "mock-tests",
  status: "draft",
  duration: 60,
  totalQuestions: 0,
  totalMarks: 100,
  passingMarks: 0,
  negativeMarking: 0.5,
  difficulty: "medium",
  hasSectionalTiming: true,
  timingMode: "",
  navigationMode: "free",
  autoSubmit: true,
  sectionTimeShared: false,
  isPro: false,
  isComingSoon: false,
  isLive: false,
  tags: "",
  stageIds: "11",
  sectionIds: "",
  scheduledAt: "",
  scheduledEnd: "",
  expectedVersion: 1,
};

function Harness({
  initialForm = BASE_FORM,
  seriesList = [SERIES_A, SERIES_B],
}) {
  const [formData, setFormData] = useState(initialForm);
  return (
    <>
      <output aria-label="Stage IDs">{formData.stageIds}</output>
      <TestFormModal
        isOpen
        onClose={vi.fn()}
        onSubmit={vi.fn()}
        formData={formData}
        setFormData={setFormData}
        editingId={null}
        contextLabel=""
        saving={false}
        relationshipSummary={null}
        availableSections={[]}
        allSubCategories={[]}
        flatTestCategories={[]}
        selectedPresetId=""
        setSelectedPresetId={vi.fn()}
        applySectionPreset={vi.fn()}
        seriesList={seriesList}
        selectedSeries={null}
        stages={STAGES}
      />
    </>
  );
}

const optionLabels = (select) =>
  within(select)
    .getAllByRole("option")
    .map((option) => option.textContent);

describe("TestFormModal stage scope", () => {
  it("lists only the stages linked to the selected series", () => {
    render(<Harness />);

    const stageSelect = screen.getByLabelText("Stage");
    expect(optionLabels(stageSelect)).toEqual(["No specific stage", "Tier 1"]);
    expect(
      within(stageSelect).queryByRole("option", { name: "Mains" }),
    ).not.toBeInTheDocument();
  });

  it("falls back to the series exam stages when the series has no stage links", () => {
    render(
      <Harness
        seriesList={[SERIES_NO_STAGES]}
        initialForm={{ ...BASE_FORM, testSeriesId: "3", stageId: "" }}
      />,
    );

    const stageSelect = screen.getByLabelText("Stage");
    expect(optionLabels(stageSelect)).toEqual(["No specific stage", "Tier 1"]);
  });

  it("clears the stage when the series changes and the stage is no longer valid", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByLabelText("Stage")).toHaveValue("11");

    await user.selectOptions(screen.getByLabelText(/Test Series/), "2");

    const stageSelect = screen.getByLabelText("Stage");
    expect(stageSelect).toHaveValue("");
    expect(optionLabels(stageSelect)).toEqual(["No specific stage", "Mains"]);
  });

  it("keeps the stage when it is also linked to the newly selected series", async () => {
    const user = userEvent.setup();
    const sharedSeries = { id: 4, title: "Series D", stages: [11] };
    render(<Harness seriesList={[SERIES_A, sharedSeries]} />);

    await user.selectOptions(screen.getByLabelText(/Test Series/), "4");

    expect(screen.getByLabelText("Stage")).toHaveValue("11");
  });

  it("removes incompatible secondary stages even when the primary stage is shared", async () => {
    const user = userEvent.setup();
    const sharedSeries = { id: 4, title: "Series D", stages: [11] };
    render(
      <Harness
        initialForm={{ ...BASE_FORM, stageIds: "11, 21" }}
        seriesList={[{ ...SERIES_A, stages: [11, 21] }, sharedSeries]}
      />,
    );

    await user.selectOptions(screen.getByLabelText(/Test Series/), "4");

    expect(screen.getByLabelText("Stage")).toHaveValue("11");
    expect(screen.getByLabelText("Stage IDs")).toHaveTextContent(/^11$/);
  });

  it("flags an existing stage that is not linked to the series", () => {
    render(
      <Harness
        initialForm={{ ...BASE_FORM, testSeriesId: "2", stageId: "11" }}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      /not linked to the selected test series/i,
    );
    expect(
      screen.getByRole("option", {
        name: /Tier 1 .*not linked to this series/,
      }),
    ).toBeInTheDocument();
  });
});
