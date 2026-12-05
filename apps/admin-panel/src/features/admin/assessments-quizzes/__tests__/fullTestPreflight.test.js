import { expect, it, vi } from "vitest";
import {
  formatImportDiagnostic,
  runFullTestPreflight,
} from "../components/fullTestPreflight";

it("dry-runs selected records with the existing API and retains per-test issues", async () => {
  const file = {
    text: async () =>
      JSON.stringify({ tests: [{ sections: [] }, { sections: [] }, {}] }),
  };
  const preview = vi.fn().mockResolvedValue({
    data: {
      success: true,
      data: {
        warnings: [{ sectionId: "Maths", message: "Missing subject" }],
        errors: [],
        questionsFound: 0,
      },
    },
  });
  const signal = new AbortController().signal;
  const results = await runFullTestPreflight({
    file,
    selectedTests: [
      { index: 1, title: "Selected Test" },
      { index: 2, title: "Broken Test" },
    ],
    strict: true,
    preview,
    signal,
  });
  expect(preview).toHaveBeenCalledTimes(1);
  const [payload, config] = preview.mock.calls[0];
  expect(payload.get("file").name).toBe("test-2.json");
  expect(payload.get("strict")).toBe("true");
  expect(config.signal).toBe(signal);
  expect(results.map(({ index }) => index)).toEqual([1, 2]);
  expect(formatImportDiagnostic(results[0].warnings[0])).toContain(
    "Missing subject",
  );
  expect(results[1].errors).toEqual([
    "The selected test has no sections array.",
  ]);
});

it("reports a rejected preflight for a selected test without throwing away prior diagnostics", async () => {
  const preview = vi
    .fn()
    .mockResolvedValueOnce({
      data: { success: true, data: { warnings: ["Existing paper"] } },
    })
    .mockRejectedValueOnce({
      response: { data: { message: "Unknown taxonomy path" } },
    });
  const results = await runFullTestPreflight({
    file: {
      text: async () => JSON.stringify([{ sections: [] }, { sections: [] }]),
    },
    selectedTests: [{ index: 0 }, { index: 1 }],
    strict: false,
    preview,
    signal: new AbortController().signal,
  });
  expect(results[0].warnings).toEqual(["Existing paper"]);
  expect(results[1].errors).toEqual(["Unknown taxonomy path"]);
});
