import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { HelmetProvider } from "react-helmet-async";
import ExamInfoNew from "../pages/exams/ExamInfoNew";
import {
  getExamCategories,
  getExams,
  getTestSeries,
  getExamUpdates,
  getExamYearlyData,
  api,
} from "../shared/lib/dataService";

vi.mock("../shared/providers/AuthContext", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("../shared/lib/dataService", () => ({
  getExamCategories: vi.fn(),
  getExams: vi.fn(),
  getTestSeries: vi.fn(),
  getExamUpdates: vi.fn(),
  getExamYearlyData: vi.fn(),
  api: { get: vi.fn(), post: vi.fn() },
}));

const renderExam = (examId = "ssc-cgl") =>
  render(
    <HelmetProvider>
      <MemoryRouter initialEntries={["/exam/" + examId]}>
        <Routes>
          <Route path="/exam/:examId" element={<ExamInfoNew />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );

const openSyllabusTab = async (user) => {
  const tab = await screen.findByRole("button", { name: /^Syllabus$/ });
  await user.click(tab);
};

beforeEach(() => {
  getExamCategories.mockReset().mockResolvedValue([{ id: 1, label: "SSC" }]);
  getTestSeries.mockReset().mockResolvedValue([]);
  getExamUpdates.mockReset().mockResolvedValue({ data: { data: [] } });
  getExamYearlyData.mockReset().mockResolvedValue({ data: { data: {} } });
  api.get.mockReset().mockResolvedValue({ data: { data: [] } });
});

describe("ExamInfo Syllabus tab", () => {
  it("renders a plain-text syllabus from the database instead of a blank tab", async () => {
    const user = userEvent.setup();
    getExams.mockReset().mockResolvedValue([
      {
        id: 1,
        examId: "ssc-cgl",
        title: "SSC CGL",
        categoryId: 1,
        syllabus: "Unscoped syllabus to ignore",
      },
    ]);
    getExamYearlyData.mockResolvedValue({
      data: { data: { 2026: {
        syllabus: "Quantitative Aptitude: arithmetic and advanced maths\nGeneral Awareness: static and current affairs",
      } } },
    });
    api.get.mockResolvedValue({ data: { data: {
      id: 1, examId: "ssc-cgl", categoryId: 1, title: "SSC CGL",

    } } });

    renderExam();
    await openSyllabusTab(user);

    expect(
      await screen.findByText(
        /Quantitative Aptitude: arithmetic and advanced maths/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/syllabus has not been published yet/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Unscoped syllabus to ignore")).not.toBeInTheDocument();
  });

  it("labels syllabus text from a yearless public record as a general reference", async () => {
    const user = userEvent.setup();
    getExams.mockReset().mockResolvedValue([
      { id: 1, examId: "ssc-cgl", title: "SSC CGL", categoryId: 1 },
    ]);
    api.get.mockResolvedValue({
      data: { data: { id: 1, title: "SSC CGL", year: null, syllabus: "Study topic: Analogies" } },
    });
    getExamYearlyData.mockResolvedValue({
      data: { data: { 2026: {} } },
    });

    renderExam();
    await openSyllabusTab(user);

    expect(await screen.findByRole("heading", { name: "General syllabus reference" })).toBeInTheDocument();
    expect(screen.getByText("Study topic: Analogies")).toBeInTheDocument();
    expect(screen.getByText(/cycle-specific syllabus has not been published yet/i)).toBeInTheDocument();
  });

  it("does not invent a syllabus when the database syllabus is empty", async () => {
    const user = userEvent.setup();
    getExams.mockReset().mockResolvedValue([
      {
        id: 1,
        examId: "ssc-cgl",
        title: "SSC CGL",
        categoryId: 1,
        syllabus: "",
      },
    ]);

    renderExam();
    await openSyllabusTab(user);

    expect(await screen.findByText(/syllabus has not been published yet/i)).toBeInTheDocument();
    expect(screen.queryByText("Tier-I Syllabus")).not.toBeInTheDocument();
  });

  it("shows an explicit empty state when no syllabus source has content", async () => {
    const user = userEvent.setup();
    getExams.mockReset().mockResolvedValue([
      {
        id: 1,
        examId: "some-exam-without-guide",
        title: "Unknown Exam",
        categoryId: 1,
        syllabus: "",
      },
    ]);

    renderExam("some-exam-without-guide");
    await openSyllabusTab(user);

    expect(
      await screen.findByText(/syllabus has not been published yet/i),
    ).toBeInTheDocument();
  });
});

describe("ExamInfo Overview guide", () => {
  it("shows published paragraphs, cycle milestones, and their source link", async () => {
    getExams.mockReset().mockResolvedValue([
      { id: 1, examId: "ssc-cgl", title: "SSC CGL", categoryId: 1 },
    ]);
    getExamYearlyData.mockResolvedValue({
      data: {
        data: {
          2026: {
            description: "First published paragraph.\r\n\r\nSecond published paragraph.",
            importantDates: [
              {
                event: "Final application date",
                date: "2026-07-01",
                status: "Revised",
                source: "https://ssc.gov.in/example-notice",
              },
            ],
          },
        },
      },
    });

    renderExam();

    const guide = await screen.findByRole("article", { name: "About This Exam" });
    expect(guide).toHaveTextContent("First published paragraph.");
    expect(guide).toHaveTextContent("Second published paragraph.");
    expect(guide).toHaveTextContent("2026 recruitment timeline");
    expect(guide).toHaveTextContent(/1 Jul 2026\s*\(Revised\)/);
    expect(screen.getByRole("link", { name: "Source for Final application date" })).toHaveAttribute(
      "href",
      "https://ssc.gov.in/example-notice",
    );
  });

  it("does not show a dated description in a different recruitment year", async () => {
    getExams.mockReset().mockResolvedValue([
      { id: 1, examId: "ssc-cgl", title: "SSC CGL", categoryId: 1, year: 2025, description: "2025 cycle details" },
    ]);
    getExamYearlyData.mockResolvedValue({ data: { data: { 2026: { vacancy: 500 } } } });

    renderExam();

    const guide = await screen.findByRole("article", { name: "About This Exam" });
    expect(guide).toHaveTextContent("Exam overview is not published yet.");
    expect(guide).not.toHaveTextContent("2025 cycle details");
    expect(guide).not.toHaveTextContent("recruitment timeline");
  });
});


it("opens Report an Error and restores its keyboard trigger without reporting (ID 13)", async () => {
  getExams.mockResolvedValue([
    { id: 1, examId: "ssc-cgl", title: "SSC CGL", categoryId: 1 },
  ]);
  api.get.mockResolvedValue({
    data: { data: { id: 1, title: "SSC CGL", categoryId: 1 } },
  });
  renderExam();
  const opener = await screen.findByTitle("Report an error");
  opener.focus();
  fireEvent.click(opener);
  const dialog = await screen.findByRole("dialog", { name: "Report an Error" });
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  expect(dialog).not.toBeInTheDocument();
  expect(opener).toHaveFocus();
  expect(api.post).not.toHaveBeenCalled();
});
