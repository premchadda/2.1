import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import TestRevisionsDrawer, {
  computeRevisionDiff,
} from "../components/TestRevisionsDrawer";
import { testsAPI } from "../../../../shared/lib/api/testsAPI.js";

vi.mock("../../../../shared/lib/api/testsAPI.js", () => ({
  testsAPI: {
    getRevisions: vi.fn(),
    getRevision: vi.fn(),
    createRevision: vi.fn(),
  },
}));

const snapV1 = {
  format: 2,
  source: "publish",
  publishedAt: "2026-01-01T00:00:00.000Z",
  test: { title: "Mock 1", status: "published", total_marks: 100 },
  sections: [
    { id: 1, name: "Part A" },
    { id: 2, name: "Part B" },
  ],
  placements: [
    {
      question_id: 10,
      section_id: 1,
      question_number: 1,
      order_index: 1,
      passage_id: null,
    },
    {
      question_id: 11,
      section_id: 1,
      question_number: 2,
      order_index: 2,
      passage_id: 5,
    },
    {
      question_id: 12,
      section_id: 2,
      question_number: 3,
      order_index: 1,
      passage_id: null,
    },
  ],
};

const snapV2 = {
  format: 2,
  source: "publish",
  publishedAt: "2026-02-01T00:00:00.000Z",
  test: { title: "Mock 1 (Revised)", status: "published", total_marks: 120 },
  sections: [
    { id: 1, name: "Part A" },
    { id: 2, name: "Part B (Updated)" },
    { id: 3, name: "Part C" },
  ],
  placements: [
    {
      question_id: 10,
      section_id: 1,
      question_number: 1,
      order_index: 1,
      passage_id: null,
    },
    {
      question_id: 13,
      section_id: 2,
      question_number: 2,
      order_index: 2,
      passage_id: null,
    },
    {
      question_id: 12,
      section_id: 3,
      question_number: 3,
      order_index: 1,
      passage_id: null,
    },
  ],
};

describe("computeRevisionDiff", () => {
  it("detects field, section and placement changes", () => {
    const diff = computeRevisionDiff(snapV1, snapV2);
    expect(diff.fieldChangeTotal).toBe(2);
    expect(diff.fieldChanges.map((c) => c.field).sort()).toEqual([
      "title",
      "total_marks",
    ]);
    expect(diff.sectionsAdded).toEqual(["Part C"]);
    expect(diff.sectionsRemoved).toEqual([]);
    expect(diff.sectionsRenamed).toEqual([
      { id: "2", from: "Part B", to: "Part B (Updated)" },
    ]);
    expect(diff.placementsAdded).toBe(2);
    expect(diff.placementsRemoved).toBe(2);
    expect(diff.movedCount).toBe(1);
    expect(diff.sectionCountDeltas).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ label: "Part A", from: 2, to: 1, delta: -1 }),
        expect.objectContaining({ label: "Part C", from: 0, to: 1, delta: 1 }),
      ]),
    );
  });

  it("reports no changes for identical snapshots", () => {
    const diff = computeRevisionDiff(snapV1, structuredClone(snapV1));
    expect(diff.fieldChangeTotal).toBe(0);
    expect(diff.placementsAdded).toBe(0);
    expect(diff.placementsRemoved).toBe(0);
    expect(diff.movedCount).toBe(0);
  });
});

describe("TestRevisionsDrawer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("lists revisions and compares two selected snapshots", async () => {
    testsAPI.getRevisions.mockResolvedValue({
      data: {
        success: true,
        data: [
          {
            id: 22,
            version_number: 2,
            status: "published",
            created_at: "2026-02-01T00:00:00Z",
            placement_count: 3,
          },
          {
            id: 11,
            version_number: 1,
            status: "published",
            created_at: "2026-01-01T00:00:00Z",
            placement_count: 3,
          },
        ],
      },
    });
    testsAPI.getRevision.mockImplementation(async (_testId, revisionId) => ({
      data: {
        success: true,
        data: { id: revisionId, snapshot: revisionId === 22 ? snapV2 : snapV1 },
      },
    }));

    render(
      <TestRevisionsDrawer
        test={{ id: 7, title: "Mock 1" }}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText("Revision History")).toBeTruthy();
    expect(await screen.findByText("v2")).toBeTruthy();
    expect(screen.getByText("v1")).toBeTruthy();

    const compareButtons = screen.getAllByRole("button", { name: /compare/i });
    expect(compareButtons).toHaveLength(2);
    fireEvent.click(compareButtons[0]);
    fireEvent.click(compareButtons[1]);

    await waitFor(() => expect(testsAPI.getRevision).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/Comparison: v1/)).toBeTruthy();
    expect(screen.getByText("total_marks")).toBeTruthy();
  });

  it("shows an empty state when the test has no revisions", async () => {
    testsAPI.getRevisions.mockResolvedValue({
      data: { success: true, data: [] },
    });
    render(
      <TestRevisionsDrawer
        test={{ id: 7, title: "Draft Test" }}
        onClose={vi.fn()}
      />,
    );
    expect(await screen.findByText(/No frozen revisions yet/)).toBeTruthy();
  });
});
