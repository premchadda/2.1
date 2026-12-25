import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import AdaptiveExamsStudio from "../AdaptiveExamsStudio";
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
}));
vi.mock("../../../../shared/lib/dataService.js", () => ({
  adminAPI: { apiClient: mocks },
}));
const ok = (data) => ({ data: { success: true, data } });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
const linksTab = () =>
  fireEvent.click(screen.getByRole("button", { name: "PYP Study Links" }));
const change = (label, value) =>
  fireEvent.change(screen.getByPlaceholderText(label), { target: { value } });
beforeEach(() => {
  vi.resetAllMocks();
  mocks.get.mockResolvedValue(ok([]));
});

it("can attach a valid KB block with explicit learner verification, never defaults to verified", async () => {
  mocks.post.mockResolvedValue(ok({ id: 1, is_verified: true }));
  render(<AdaptiveExamsStudio />);
  linksTab();
  change("Question ID", "27");
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: "note_block" },
  });
  change("Label (e.g. Laxmikanth Ch. 19 p. 214)", "Fixture note source");
  change("KB block UID", "fixture-block");
  const verified = screen.getByRole("checkbox", {
    name: /Verified for learners/i,
  });
  expect(verified).not.toBeChecked();
  fireEvent.click(verified);
  fireEvent.click(screen.getByRole("button", { name: "Attach Source Link" }));
  await waitFor(() =>
    expect(mocks.post).toHaveBeenCalledWith(
      "/admin/stage2/study-links",
      expect.objectContaining({
        questionId: 27,
        linkType: "note_block",
        kbBlockUid: "fixture-block",
        isVerified: true,
      }),
    ),
  );
});

it("retains the newly loaded question links when an earlier lookup resolves late", async () => {
  const one = deferred();
  const two = deferred();
  mocks.get.mockImplementation((url) =>
    url.includes("questionId=1")
      ? one.promise
      : url.includes("questionId=2")
        ? two.promise
        : Promise.resolve(ok([])),
  );
  render(<AdaptiveExamsStudio />);
  linksTab();
  change("Lookup Question ID", "1");
  fireEvent.click(screen.getByRole("button", { name: "Load" }));
  change("Lookup Question ID", "2");
  fireEvent.click(screen.getByRole("button", { name: "Load" }));
  await act(async () =>
    two.resolve(
      ok([
        { id: 2, label: "Current source", question_id: 2, link_type: "video" },
      ]),
    ),
  );
  expect(await screen.findByText("Current source")).toBeInTheDocument();
  await act(async () =>
    one.resolve(
      ok([{ id: 1, label: "Old source", question_id: 1, link_type: "video" }]),
    ),
  );
  expect(screen.getByText("Current source")).toBeInTheDocument();
  expect(screen.queryByText("Old source")).not.toBeInTheDocument();
});

it("limits the normalization results to one page without losing any rankings", async () => {
  const results = Array.from({ length: 300 }, (_, i) => ({
    attemptId: `attempt-${i + 1}`,
    shiftKey: "S1",
    rawScore: 150 - i,
    normalizedScore: 150 - i,
    percentile: 90,
    rankStandard: i + 1,
    rankDense: i + 1,
  }));
  mocks.post.mockResolvedValue(ok({ results }));
  render(<AdaptiveExamsStudio />);
  fireEvent.click(
    screen.getByRole("button", { name: "Normalization Preview" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Run Dry-Run Preview" }));
  await screen.findByText("attempt-1");
  expect(screen.getAllByRole("row")).toHaveLength(51);
  expect(screen.queryByText("attempt-51")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(await screen.findByText("attempt-51")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Last page" }));
  expect(await screen.findByText("attempt-300")).toBeInTheDocument();
});

it("verifies and unverifies an existing link only after explicit action with a valid target", async () => {
  const link = {
    id: 9,
    label: "Fixture video source",
    question_id: 27,
    video_id: "fixture-video",
    link_type: "video",
    is_verified: false,
  };
  mocks.get.mockImplementation(async (url) =>
    ok(url.includes("study-links") ? [link] : []),
  );
  mocks.patch.mockImplementation(async (_url, body) =>
    ok({ ...link, is_verified: body.isVerified }),
  );
  render(<AdaptiveExamsStudio />);
  linksTab();
  change("Lookup Question ID", "27");
  fireEvent.click(screen.getByRole("button", { name: "Load" }));
  expect(
    await screen.findByText(/Unverified • hidden from learners/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Verify for learners" }));
  await waitFor(() =>
    expect(mocks.patch).toHaveBeenNthCalledWith(
      1,
      "/admin/stage2/study-links/9/verification",
      { isVerified: true },
    ),
  );
  expect(
    await screen.findByText(/Verified • visible to learners/),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Unverify" }));
  expect(
    await screen.findByText(/Unverified • hidden from learners/),
  ).toBeInTheDocument();
  expect(mocks.patch).toHaveBeenNthCalledWith(
    2,
    "/admin/stage2/study-links/9/verification",
    { isVerified: false },
  );
});

it("does not expose verification or removal to an editor without the content write permissions", async () => {
  mocks.get.mockImplementation(async (url) =>
    ok(
      url.includes("study-links")
        ? [
            {
              id: 9,
              label: "Fixture source",
              question_id: 27,
              video_id: "fixture",
              link_type: "video",
            },
          ]
        : [],
    ),
  );
  render(
    <AdaptiveExamsStudio
      canCreateLinks={false}
      canEditLinks={false}
      canDeleteLinks={false}
    />,
  );
  linksTab();
  expect(
    screen.getByRole("button", { name: "Attach Source Link" }),
  ).toBeDisabled();
  expect(
    screen.getByRole("checkbox", { name: "Verified for learners" }),
  ).toBeDisabled();
  change("Lookup Question ID", "27");
  fireEvent.click(screen.getByRole("button", { name: "Load" }));
  await screen.findByText("Fixture source");
  expect(
    screen.queryByRole("button", { name: "Verify for learners" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Delete link" }),
  ).not.toBeInTheDocument();
});
