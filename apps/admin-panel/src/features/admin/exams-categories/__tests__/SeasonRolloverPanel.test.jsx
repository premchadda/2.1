import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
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
