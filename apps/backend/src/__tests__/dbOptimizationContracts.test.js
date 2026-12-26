import { describe, expect, it, jest } from "@jest/globals";
import { getTestRevision } from "../modules/tests/testRevisions.service.js";
import { cloneTestPlacements } from "../modules/tests/cloneTestPlacements.js";

describe("bounded database placement/revision optimizations", () => {
  it("version-checked pinned revision copies never bypass visible database row or return stale mutated views", async () => {
    const row = {
      id: "synthetic-revision",
      test_id: 901,
      version_number: 1,
      status: "published",
      snapshot_version: "100",
      snapshot: { placements: [{ question_id: 7, correct_option: 1 }] },
    };
    const db = {
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [row] })
        .mockResolvedValueOnce({ rows: [{ ...row, snapshot: null }] })
        .mockResolvedValueOnce({
          rows: [
            {
              ...row,
              snapshot_version: "101",
              snapshot: { placements: [{ question_id: 8, correct_option: 0 }] },
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] }),
    };
    const first = await getTestRevision(db, 901, row.id, {
      usePreparedSnapshot: true,
    });
    first.snapshot.placements[0].correct_option = 3;
    const second = await getTestRevision(db, 901, row.id, {
      usePreparedSnapshot: true,
    });
    expect(second.snapshot.placements[0].correct_option).toBe(1);
    expect(db.query.mock.calls[1][0]).toContain("CASE WHEN xmin::text=$3");
    expect(db.query.mock.calls[1][1]).toEqual([row.id, 901, "100"]);
    const updated = await getTestRevision(db, 901, row.id, {
      usePreparedSnapshot: true,
    });
    expect(updated.snapshot.placements[0].question_id).toBe(8);
    expect(
      await getTestRevision(db, 901, row.id, { usePreparedSnapshot: true }),
    ).toBeNull();
    expect(db.query).toHaveBeenCalledTimes(4);
  });
  it("does not retain oversized adaptive snapshot or change admin legacy query shape", async () => {
    const row = {
      id: "synthetic-oversize",
      test_id: 902,
      status: "published",
      snapshot_version: "200",
      snapshot: {
        placements: Array.from({ length: 2001 }, (_, i) => ({ id: i })),
      },
    };
    const db = { query: jest.fn().mockResolvedValue({ rows: [row] }) };
    await getTestRevision(db, 902, row.id, { usePreparedSnapshot: true });
    await getTestRevision(db, 902, row.id, { usePreparedSnapshot: true });
    expect(db.query.mock.calls[1][1]).toEqual([row.id, 902]);
    await getTestRevision(db, 902, row.id);
    expect(db.query.mock.calls[2][0]).toBe(
      "SELECT * FROM test_revisions WHERE id = $1 AND test_id = $2",
    );
  });
  it("chunks clone placements, preserves ordering, null mapping and numeric strings", async () => {
    const db = { query: jest.fn().mockResolvedValue({ rowCount: 1000 }) };
    const items = Array.from({ length: 1001 }, (_, i) => ({
      id: i + 1,
      placement_section_id: i % 2 ? 12 : null,
      placement_number: i + 1,
      placement_order: i + 1,
      placement_marks: "2.00",
      placement_negative_marks: "0.50",
    }));
    await cloneTestPlacements(db, 99, items, new Map([[12, 44]]));
    expect(db.query).toHaveBeenCalledTimes(2);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("WITH ORDINALITY");
    expect(sql).toContain("ORDER BY p.ordinal");
    expect(params[0]).toBe(99);
    expect(params[1]).toHaveLength(1000);
    expect(params[2].slice(0, 4)).toEqual([null, 44, null, 44]);
    expect(params[5].slice(0, 2)).toEqual(["2.00", "2.00"]);
    expect(db.query.mock.calls[1][1][1]).toEqual([1001]);
    const empty = { query: jest.fn() };
    await cloneTestPlacements(empty, 99, [], new Map());
    expect(empty.query).not.toHaveBeenCalled();
  });
});
