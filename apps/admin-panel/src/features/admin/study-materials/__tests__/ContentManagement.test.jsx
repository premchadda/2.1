import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));

vi.mock("../../../../shared/lib/dataService", () => ({
  apiClient: { get, post },
}));
vi.mock("../../../../shared/components/common/VideoPlayer", () => ({
  default: () => null,
}));
vi.mock("../../../../shared/components/common/PDFViewer", () => ({
  default: () => null,
}));
vi.mock("../../../../shared/components/common/ContentReader", () => ({
  default: () => null,
}));

import ContentManagement from "../ContentManagement";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it("separates colliding subject and material IDs when browsing or saving content", async () => {
  const subjects = [{ id: 7, name: "Algebra" }];
  const materials = [
    { id: 7, title: "Chemistry material" },
    { id: 12, title: "Algebra material", subject_id: 7 },
  ];
  const videos = [
    { id: 21, title: "Chemical reactions", study_material_id: 7 },
    { id: 22, title: "Linear equations", study_material_id: 12 },
    { id: 23, title: "Algebra overview", subject_id: 7 },
  ];
  const rowsByUrl = {
    "/admin/subjects": subjects,
    "/admin/study-materials": [...materials, ...materials],
    "/admin/subjects-list": [...materials, ...materials],
    "/admin/chapters?subjectId=7": [{ id: 30, title: "Equations" }],
    "/admin/chapters?studyMaterialId=7": [{ id: 31, title: "Reactions" }],
    "/admin/subject-videos": videos,
    "/admin/subject-videos?subjectId=7": [videos[1], videos[2]],
    "/admin/subject-videos?studyMaterialId=7": [videos[0]],
  };
  get.mockImplementation(async (url) => ({
    data: { success: true, data: rowsByUrl[url] ?? [] },
  }));
  post.mockResolvedValue({ data: { success: true } });

  render(<ContentManagement />);
  const subjectScope = await screen.findByRole("combobox", { name: "Subject" });
  const materialScope = screen.getByRole("combobox", {
    name: "Study material scope",
  });
  expect(
    within(subjectScope).getByRole("option", { name: "Algebra" }),
  ).toHaveValue("7");
  expect(
    within(subjectScope).queryByRole("option", { name: "Chemistry material" }),
  ).toBeNull();
  expect(
    within(materialScope).getByRole("option", { name: "Chemistry material" }),
  ).toHaveValue("7");

  fireEvent.change(subjectScope, { target: { value: "7" } });
  await screen.findByRole("option", { name: "Equations" });
  await screen.findByText("Linear equations");
  expect(screen.getByText("Algebra overview")).toBeInTheDocument();
  expect(screen.queryByText("Chemical reactions")).not.toBeInTheDocument();
  expect(
    get.mock.calls.some(([url]) => url.includes("studyMaterialId=7")),
  ).toBe(false);

  fireEvent.change(materialScope, { target: { value: "7" } });
  expect(subjectScope).toHaveValue("");
  await screen.findByRole("option", { name: "Reactions" });
  await screen.findByText("Chemical reactions");
  expect(screen.queryByText("Linear equations")).not.toBeInTheDocument();
  expect(
    get.mock.calls.some(
      ([url]) => url === "/admin/subject-videos?studyMaterialId=7",
    ),
  ).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "Add Videos" }));
  const materialPicker = screen.getByRole("combobox", {
    name: /^Study Material \*/,
  });
  expect(materialPicker).toHaveValue("7");
  expect(
    within(materialPicker).queryByRole("option", { name: "Algebra" }),
  ).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/Title/), {
    target: { value: "Lab video" },
  });
  fireEvent.change(screen.getByLabelText("Video URL"), {
    target: { value: "https://example.com/lab.mp4" },
  });
  fireEvent.click(screen.getAllByRole("button", { name: "Add Videos" }).at(-1));
  await waitFor(() =>
    expect(post).toHaveBeenCalledWith(
      "/admin/subject-videos",
      expect.objectContaining({ studyMaterialId: "7", title: "Lab video" }),
    ),
  );
});
