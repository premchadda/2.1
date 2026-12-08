import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import SeasonRolloverPanel from "../components/SeasonRolloverPanel";

const { get, post, put, confirm, success } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  confirm: vi.fn(),
  success: vi.fn(),
}));

vi.mock("../../../../shared/lib/dataService.js", () => ({
  apiClient: { get, post, put },
}));
vi.mock("../../../../shared/components/common/ConfirmModal", () => ({
  confirmOnce: confirm,
}));
vi.mock("react-hot-toast", () => ({ toast: { success } }));

beforeEach(() => {
  vi.clearAllMocks();
});

it("previews a year, saves its draft and publishes only after confirmation", async () => {
  const source = { id: 1, title: "Banking 2026", year: 2026, status: "active" };
  const draft = { id: 2, title: "Banking 2027", year: 2027, status: "draft" };
  const preview = {
    targetYear: 2027,
    draft: {
      title: draft.title,
      seasonSlug: "banking-2027",
      configuration: {
        series: [
          {
            title: "Banking mock tests",
            slug: "banking-mock-2027",
            stages: [{ code: "prelim" }],
          },
        ],
      },
    },
    canSave: true,
    conflicts: [],
    warnings: [
      { code: "dates", message: "Review scheduling before publication." },
    ],
  };
  get.mockResolvedValueOnce({ data: { data: [source] } });
  get.mockResolvedValueOnce({ data: { data: preview } });
  post.mockResolvedValueOnce({ data: { data: draft } });
  post.mockResolvedValueOnce({
    data: { data: { ...draft, status: "upcoming" } },
  });
  confirm.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

  render(<SeasonRolloverPanel />);
  await screen.findByRole("option", { name: "Banking 2026 (2026)" });
  fireEvent.change(screen.getByLabelText("Source season"), {
    target: { value: "1" },
  });
  expect(screen.getByLabelText("Target year").value).toBe("2027");
  fireEvent.click(screen.getByRole("button", { name: "Preview rollover" }));
  expect(await screen.findByText("Banking mock tests (1 stage)")).toBeTruthy();
  expect(
    screen.getByText("Review scheduling before publication."),
  ).toBeTruthy();
  expect(post).not.toHaveBeenCalled();
  expect(get).toHaveBeenLastCalledWith("/admin/exam-seasons/1/rollover", {
    params: { year: 2027 },
  });

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(await screen.findByText("Saved rollover drafts")).toBeTruthy();
  expect(post).toHaveBeenLastCalledWith("/admin/exam-seasons/1/rollover", {
    year: 2027,
  });
  fireEvent.click(screen.getByRole("button", { name: "Publish season" }));
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Publish season" }).disabled,
    ).toBe(false),
  );
  expect(post).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Publish season" }));
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith("Upcoming exam season published."),
  );
  expect(post).toHaveBeenLastCalledWith("/admin/exam-seasons/2/publish");
  expect(screen.queryByText("Saved rollover drafts")).toBeNull();
});

it("edits validated source templates before generating a rollover", async () => {
  const source = {
    id: 12,
    title: "Banking 2026",
    year: 2026,
    status: "active",
  };
  const series = [
    {
      slug: "banking-2026",
      title: "Banking",
      stages: [{ code: "main", title: "Main" }],
    },
  ];
  get.mockResolvedValueOnce({ data: { data: [source] } });
  put.mockResolvedValueOnce({
    data: { data: { ...source, metadata: { configuration: { series } } } },
  });
  render(<SeasonRolloverPanel />);
  await screen.findByRole("option", { name: "Banking 2026 (2026)" });
  fireEvent.change(screen.getByLabelText("Source season"), {
    target: { value: "12" },
  });
  fireEvent.click(
    screen.getByRole("button", { name: "Edit source templates" }),
  );
  const editor = screen.getByLabelText("Series templates for Banking 2026");
  fireEvent.change(editor, { target: { value: "{}" } });
  fireEvent.click(screen.getByRole("button", { name: "Save templates" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("JSON array");
  expect(put).not.toHaveBeenCalled();
  fireEvent.change(editor, { target: { value: JSON.stringify(series) } });
  fireEvent.click(screen.getByRole("button", { name: "Save templates" }));
  await waitFor(() =>
    expect(success).toHaveBeenCalledWith("Season configuration saved."),
  );
  expect(put).toHaveBeenCalledWith("/admin/exam-seasons/12/configuration", {
    series,
  });
});

it("creates a season for an exam from the season editor", async () => {
  const created = {
    id: 9,
    examId: 5,
    title: "SSC CGL 2028",
    seasonSlug: "ssc-cgl-2028",
    year: 2028,
    status: "open",
    isActive: true,
  };
  get.mockResolvedValueOnce({ data: { data: [] } });
  post.mockResolvedValueOnce({ data: { data: created } });

  render(
    <SeasonRolloverPanel exams={[{ id: 5, title: "SSC CGL", year: 2027 }]} />,
  );
  await screen.findByText("No published source seasons are available.");
  fireEvent.click(screen.getByRole("button", { name: "New season" }));
  await screen.findByText("Create Exam Season");

  fireEvent.change(screen.getByLabelText("Exam *"), {
    target: { value: "5" },
  });
  fireEvent.change(screen.getByLabelText("Season Title *"), {
    target: { value: "SSC CGL 2028" },
  });
  fireEvent.change(screen.getByLabelText("Year *"), {
    target: { value: "2028" },
  });
  fireEvent.change(screen.getByLabelText("Status"), {
    target: { value: "open" },
  });
  fireEvent.change(screen.getByLabelText("Application Start"), {
    target: { value: "2027-01-10" },
  });
  fireEvent.change(screen.getByLabelText("Application End"), {
    target: { value: "2027-02-10" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create season" }));

  await waitFor(() =>
    expect(success).toHaveBeenCalledWith("Exam season created."),
  );
  expect(post).toHaveBeenCalledWith(
    "/admin/exam-seasons",
    expect.objectContaining({
      examId: 5,
      title: "SSC CGL 2028",
      seasonSlug: "ssc-cgl-2028",
      year: 2028,
      status: "open",
      applicationStartDate: "2027-01-10",
      applicationEndDate: "2027-02-10",
      isActive: true,
    }),
  );
  expect(
    await screen.findByRole("option", { name: "SSC CGL 2028 (2028)" }),
  ).toBeTruthy();
});

it("edits an existing season's year, status and active flag", async () => {
  const season = {
    id: 12,
    examId: 5,
    title: "Banking 2027",
    seasonSlug: "banking-2027",
    year: 2027,
    status: "upcoming",
    isActive: true,
  };
  get.mockResolvedValueOnce({ data: { data: [season] } });
  put.mockResolvedValueOnce({
    data: {
      data: {
        ...season,
        title: "Banking 2027 Revised",
        year: 2028,
        status: "open",
        isActive: false,
      },
    },
  });

  render(
    <SeasonRolloverPanel exams={[{ id: 5, title: "IBPS PO", year: 2027 }]} />,
  );
  await screen.findByRole("option", { name: "Banking 2027 (2027)" });
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  await screen.findByText("Edit Season: Banking 2027");

  fireEvent.change(screen.getByLabelText("Season Title *"), {
    target: { value: "Banking 2027 Revised" },
  });
  fireEvent.change(screen.getByLabelText("Year *"), {
    target: { value: "2028" },
  });
  fireEvent.change(screen.getByLabelText("Status"), {
    target: { value: "open" },
  });
  fireEvent.click(screen.getByLabelText("Active season"));
  fireEvent.click(screen.getByRole("button", { name: "Save season" }));

  await waitFor(() =>
    expect(success).toHaveBeenCalledWith("Exam season updated."),
  );
  expect(put).toHaveBeenCalledWith(
    "/admin/exam-seasons/12",
    expect.objectContaining({
      examId: 5,
      title: "Banking 2027 Revised",
      year: 2028,
      status: "open",
      isActive: false,
    }),
  );
  expect(
    await screen.findByRole("option", { name: "Banking 2027 Revised (2028)" }),
  ).toBeTruthy();
});

it("shows an explicit error instead of a blank page when seasons fail to load", async () => {
  get.mockRejectedValueOnce({
    response: { data: { message: "Seasons service unavailable" } },
  });

  render(<SeasonRolloverPanel />);

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Seasons service unavailable",
  );
  expect(
    screen.getByText("No published source seasons are available."),
  ).toBeTruthy();
});
