import { jest } from "@jest/globals";
const readContent = jest.fn();
jest.unstable_mockModule("../services/import/testContentStorage.js", () => ({
  readTestContentByPath: readContent,
}));
const { publishTestRevision } =
  await import("../modules/tests/testRevisions.service.js");

const test = {
  id: 10,
  duration: 30,
  status: "published",
  content_source: "json-file",
  content_path: "storage/tests/10.json",
  test_category_id: 20,
  timing_config: { mode: "sectional" },
};

function clientFor() {
  return {
    query: jest.fn(async (sql, args) => {
      if (sql.includes("SELECT * FROM tests WHERE")) return { rows: [test] };
      if (sql.includes("SELECT * FROM test_sections")) return { rows: [] };
      if (sql.includes("INSERT INTO test_sections")) {
        return {
          rows: JSON.parse(args[2]).map((row, index) => ({
            ...row,
            id: index + 1,
            component_level: "section",
          })),
        };
      }
      if (sql.includes("MAX(version_number)")) return { rows: [{ next: 2 }] };
      if (sql.includes("INSERT INTO test_revisions"))
        return { rows: [{ id: "revision-2" }] };
      return { rows: [] };
    }),
  };
}

describe("repair empty file-backed sections at explicit publication", () => {
  beforeEach(() => jest.clearAllMocks());

  it("publishes a new revision using the explicit file timers, without rewriting prior snapshot", async () => {
    const client = clientFor();
    readContent.mockResolvedValue({
      sections: [
        {
          name: "Math",
          duration: 1200,
          questions: [{ id: "x", correctOption: 1 }],
        },
        {
          name: "English",
          duration: 600,
          questions: [{ id: "y", correctOption: 0 }],
        },
      ],
    });
    expect(await publishTestRevision(client, 10, 42)).toEqual({
      id: "revision-2",
    });
    expect(readContent).toHaveBeenCalledWith("storage/tests/10.json", 10);
    const insert = client.query.mock.calls.find(([sql]) =>
      sql.includes("INSERT INTO test_revisions"),
    );
    const snapshot = JSON.parse(insert[1][2]);
    expect(
      snapshot.sections.map((section) => ({
        name: section.name,
        time_limit: section.time_limit,
      })),
    ).toEqual([
      { name: "Math", time_limit: 1200 },
      { name: "English", time_limit: 600 },
    ]);
    expect(snapshot.placements).toEqual([]);
    expect(JSON.stringify(snapshot)).not.toContain("correctOption");
    expect(
      client.query.mock.calls.filter(([sql]) =>
        sql.includes("UPDATE test_revisions"),
      ),
    ).toHaveLength(1);
    expect(
      client.query.mock.calls.find(([sql]) =>
        sql.includes("UPDATE test_revisions"),
      )[0],
    ).not.toContain("snapshot");
  });

  it("never invents timers or repairs from a learner backfill", async () => {
    const client = clientFor();
    readContent.mockResolvedValue({ sections: [{ name: "English" }] });
    await expect(publishTestRevision(client, 10, 42)).rejects.toMatchObject({
      code: "TIMING_CONFIGURATION_INVALID",
    });
    expect(
      client.query.mock.calls.some(
        ([sql]) =>
          sql.includes("INSERT INTO test_sections") ||
          sql.includes("INSERT INTO test_revisions"),
      ),
    ).toBe(false);
    readContent.mockClear();
    await expect(
      publishTestRevision(clientFor(), 10, 42, { source: "backfill" }),
    ).rejects.toMatchObject({ code: "TIMING_CONFIGURATION_INVALID" });
    expect(readContent).not.toHaveBeenCalled();
  });
});
