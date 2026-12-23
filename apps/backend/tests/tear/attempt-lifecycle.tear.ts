import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";
import {
  ATTEMPT_STATES,
  isValidAttemptTransition,
} from "../../src/constants/lifecycle.constants.js";
import {
  assertMutableAttempt,
  isAttemptClosed,
} from "../../src/modules/attempts/attemptGuards.js";
import { scoreQuestionAnswer } from "../../src/shared/utils/scoreAttempt.js";
import { resolveAnswerConflict } from "../../src/services/core/syncReplayService.js";

type Act =
  | { op: "answer"; questionId: string; option: number; ts: number }
  | { op: "pause" }
  | { op: "resume" }
  | { op: "submit" }
  | { op: "syncConflict"; questionId: string; option: number; ts: number };

type Reply = {
  ok: boolean;
  code?: number;
  status: string;
  score?: number;
  conflict?: boolean;
};

interface Snap {
  status: string;
  closed: boolean;
  answerCount: number;
  score: number | null;
}

interface ModelState {
  closedAtStep: number | null;
  stepTs: number;
  submitSuccesses: number;
}

class AttemptApp {
  status: string = ATTEMPT_STATES.IN_PROGRESS;
  answers = new Map<string, { selectedOption: number; updatedAt: string }>();
  finalScore: number | null = null;
  readonly correctKey: Record<string, number> = { q1: 1, q2: 2 };

  async apply(a: Act): Promise<Reply> {
    if (a.op === "answer") {
      try {
        assertMutableAttempt({
          status: this.status,
          isCompleted: this.finalScore !== null,
        });
      } catch (err: any) {
        return { ok: false, code: err.statusCode, status: this.status };
      }
      this.answers.set(a.questionId, {
        selectedOption: a.option,
        updatedAt: new Date(a.ts).toISOString(),
      });
      return { ok: true, status: this.status };
    }

    if (a.op === "syncConflict") {
      try {
        assertMutableAttempt({
          status: this.status,
          isCompleted: this.finalScore !== null,
        });
      } catch (err: any) {
        return { ok: false, code: err.statusCode, status: this.status };
      }
      const prev = this.answers.get(a.questionId);
      const resolution = resolveAnswerConflict(prev, {
        selectedOption: a.option,
        updatedAt: new Date(a.ts).toISOString(),
      });
      if (resolution.winner === "client") {
        this.answers.set(a.questionId, {
          selectedOption: a.option,
          updatedAt: new Date(a.ts).toISOString(),
        });
      }
      return { ok: true, status: this.status, conflict: resolution.conflict };
    }

    if (a.op === "pause") {
      if (!isValidAttemptTransition(this.status, ATTEMPT_STATES.PAUSED)) {
        return { ok: false, code: 409, status: this.status };
      }
      this.status = ATTEMPT_STATES.PAUSED;
      return { ok: true, status: this.status };
    }

    if (a.op === "resume") {
      if (!isValidAttemptTransition(this.status, ATTEMPT_STATES.IN_PROGRESS)) {
        return { ok: false, code: 409, status: this.status };
      }
      this.status = ATTEMPT_STATES.IN_PROGRESS;
      return { ok: true, status: this.status };
    }

    // submit
    try {
      assertMutableAttempt({
        status: this.status,
        isCompleted: this.finalScore !== null,
      });
    } catch (err: any) {
      return { ok: false, code: err.statusCode, status: this.status };
    }
    // Yield to expose any check-then-act race under concurrent rounds.
    await Promise.resolve();
    if (this.finalScore !== null || isAttemptClosed({ status: this.status })) {
      return { ok: false, code: 409, status: this.status };
    }
    let total = 0;
    for (const [qId, ans] of this.answers.entries()) {
      const scored = scoreQuestionAnswer({
        question: { question_type: "single_correct" },
        selectedOption: ans.selectedOption,
        correctOption: this.correctKey[qId],
        positive: 2,
        negative: 0.5,
      });
      total += scored.delta;
    }
    this.status = ATTEMPT_STATES.COMPLETED;
    this.finalScore = Number(total.toFixed(2));
    return { ok: true, status: this.status, score: this.finalScore };
  }

  observe(): Snap {
    return {
      status: this.status,
      closed: isAttemptClosed({
        status: this.status,
        isCompleted: this.finalScore !== null,
      }),
      answerCount: this.answers.size,
      score: this.finalScore,
    };
  }
}

const attemptHost = host<AttemptApp, Act, Reply, Snap>({
  open: () => new AttemptApp(),
  act: (app, a) => app.apply(a),
  observe: (app) => app.observe(),
});

export default test<Act, ModelState, { attempt: typeof attemptHost }>({
  id: "attempt-lifecycle",
  maxSteps: 16,
  concurrency: 2,
  hosts: { attempt: attemptHost },
  state: () => ({
    closedAtStep: null,
    stepTs: 1_750_000_000_000,
    submitSuccesses: 0,
  }),
  choices(w): Choice<Act>[] {
    const ts = w.state.stepTs;
    return [
      choice<Act>({ op: "answer", questionId: "q1", option: 1, ts }, 2),
      choice<Act>({ op: "answer", questionId: "q2", option: 0, ts }, 2),
      choice<Act>({
        op: "syncConflict",
        questionId: "q1",
        option: 2,
        ts: ts - 1000,
      }),
      choice<Act>({ op: "pause" }),
      choice<Act>({ op: "resume" }),
      choice<Act>({ op: "submit" }, 2),
    ];
  },
  act(w, a) {
    w.state.stepTs += 2000;
    w.hosts.attempt.send(a);
  },
  reply(w, sent, reply) {
    const r = reply as Reply;
    if (sent.action.op === "submit" && r.ok) {
      w.state.submitSuccesses += 1;
      assert(
        w.state.submitSuccesses === 1,
        "submit-at-most-once",
        `attempt submitted ${w.state.submitSuccesses} times`,
      );
      w.state.closedAtStep = sent.step;
    }
    if (
      w.state.closedAtStep !== null &&
      sent.step > w.state.closedAtStep &&
      sent.action.op !== "submit" &&
      r.ok
    ) {
      assert(
        false,
        "closed-attempt-immutable",
        `${sent.action.op} succeeded in step ${sent.step} after attempt closed at step ${w.state.closedAtStep}`,
      );
    }
  },
  check(w) {
    const snap = w.snapshots.attempt;
    if (w.state.closedAtStep !== null) {
      assert(
        snap.closed === true,
        "stays-closed",
        "attempt reopened after submission",
      );
    }
    if (snap.score !== null) {
      assert(
        snap.score >= -1 && snap.score <= 4,
        "score-within-bounds",
        `score ${snap.score} outside [-1, 4]`,
      );
    }
  },
});
