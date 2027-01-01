import { describe, expect, it } from "vitest";
import { editorErrorMessages } from "../components/assessmentEditorState.js";

describe("assessment save errors", () => {
  it("displays nested backend validation errors instead of hiding them", () => {
    const response = {
      data: {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "Validation failed",
          errors: [{ field: "examId", message: "examId must be a string" }],
        },
      },
    };
    expect(editorErrorMessages({ response }, "fallback")).toEqual([
      "examId: examId must be a string",
    ]);
  });

  it("preserves top-level and nested errors, deduplicating repeats", () => {
    const errors = [{ field: "duration", message: "Must be positive" }];
    expect(
      editorErrorMessages(
        {
          response: {
            data: {
              errors,
              error: { errors: [...errors, "Invalid schedule"] },
            },
          },
        },
        "fallback",
      ),
    ).toEqual(["duration: Must be positive", "Invalid schedule"]);
  });

  it("uses nested or top-level message and preserves the network fallback", () => {
    expect(
      editorErrorMessages(
        { response: { data: { error: { message: "Validation failed" } } } },
        "fallback",
      ),
    ).toEqual(["Validation failed"]);
    expect(
      editorErrorMessages(
        { response: { data: { message: "Version conflict" } } },
        "fallback",
      ),
    ).toEqual(["Version conflict"]);
    expect(editorErrorMessages(new Error("network"), "fallback")).toEqual([
      "fallback",
    ]);
  });
});
