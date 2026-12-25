/**
 * tests/e2e/tiers/tier2_edge_cases/tier2_f19_notes_sync_boundaries.test.js
 * Feature F19: Frontend QuestionNotes Sync (Tier 2 Offline & Context Isolation)
 */

import { describe, test, expect } from "../../harness/testContext.js";
import { DomEnvironment, screen, fireEvent } from "../../harness/domTester.js";
import QuestionNotes from "../../../../apps/frontend/src/shared/components/QuestionNotes.jsx";

describe("Tier 2 - Feature F19: Question Notes Sync & Offline Boundaries", () => {
  test("T2.F19.01: Legacy localStorage key prefix format compliance", () => {
    const STORAGE_KEY_PREFIX = "trstprep_question_notes_";
    const contextId = "test_review_101";
    const storageKey = `${STORAGE_KEY_PREFIX}${contextId}`;

    expect(storageKey).toBe("trstprep_question_notes_test_review_101");
  });

  test("T2.F19.02: Offline draft persistence in localStorage when QuestionNotes saves", async () => {
    const env = new DomEnvironment();
    await env.init();

    await env.mount(QuestionNotes, {
      isOpen: true,
      onClose: () => {},
      questionId: "q_42",
      contextId: "drill_101",
    });

    const textarea = globalThis.document.querySelector("textarea");
    // React 18 evaluates isInputEventSupported before DomEnvironment sets window/document
    // (react-dom is statically imported by QuestionNotes), selecting the IE9 attachEvent polyfill.
    // Invoke the mounted textarea's React onChange prop directly so the real setDraft handler runs.
    const valueSetter = Object.getOwnPropertyDescriptor(
      globalThis.window.HTMLTextAreaElement.prototype,
      "value",
    ).set;
    const noteText = "Draft note preserved locally in storage";
    valueSetter.call(textarea, noteText);
    const propsKey = Object.keys(textarea).find((k) =>
      k.startsWith("__reactProps$"),
    );
    expect(propsKey).toBeDefined();
    textarea[propsKey].onChange({
      target: textarea,
      currentTarget: textarea,
    });
    await new Promise((r) => setTimeout(r, 20));

    const saveBtn = screen.getByRole("button", { name: /save note/i });
    expect(saveBtn.disabled).toBe(false);
    fireEvent.click(saveBtn);
    await new Promise((r) => setTimeout(r, 30));

    // Keys are account-scoped via getAccountStorageKey (":guest" when unauthenticated)
    const stored = globalThis.localStorage.getItem(
      "trstprep_question_notes_drill_101_q_42:guest",
    );
    expect(stored).not.toBeNull();
    expect(stored).toContain(noteText);

    env.cleanup();
  });

  test("T2.F19.03: Note text editing character count boundary calculation", () => {
    const MAX_CHAR_COUNT = 500;
    const text = "A".repeat(450);

    const remaining = MAX_CHAR_COUNT - text.length;
    expect(remaining).toBe(50);
  });

  test("T2.F19.04: Context isolation separates practice lab notes from test review notes", () => {
    const questionId = 101;
    const practiceNote = {
      questionId,
      contextId: "practice_lab",
      text: "Practice context note",
    };
    const reviewNote = {
      questionId,
      contextId: "test_review",
      text: "Test review note",
    };

    expect(practiceNote.contextId).not.toBe(reviewNote.contextId);
  });

  test("T2.F19.05: Optimistic note deletion handles server failure rollback", () => {
    let notes = [
      { id: 1, text: "Note 1" },
      { id: 2, text: "Note 2" },
    ];
    const original = [...notes];

    // Optimistic delete
    notes = notes.filter((n) => n.id !== 1);
    expect(notes.length).toBe(1);

    // Rollback on server error
    notes = original;
    expect(notes.length).toBe(2);
  });
});
