import { describe, expect, it } from "vitest";
import { ValidationError } from "@trstprep/shared-config";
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

  it("extracts actual interceptor-wrapped publication errors", () => {
    const error = new ValidationError("Cannot publish: validation failed", {
      success: false,
      code: "VALIDATION_FAILED",
      errors: [
        {
          field: "totalQuestions",
          message: "Test must have totalQuestions > 0 before publishing",
        },
        {
          field: "totalMarks",
          message: "Test must have totalMarks > 0 before publishing",
        },
      ],
    });
    expect(editorErrorMessages(error, "fallback")).toEqual([
      "totalQuestions: Test must have totalQuestions > 0 before publishing",
      "totalMarks: Test must have totalMarks > 0 before publishing",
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
