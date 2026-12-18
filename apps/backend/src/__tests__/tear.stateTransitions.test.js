import { describe, expect } from "@jest/globals";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/jest";
import {
  ATTEMPT_STATES,
  isValidAttemptTransition,
} from "../constants/lifecycle.constants.js";
import {
  CLOSED_ATTEMPT_STATUSES,
  assertMutableAttempt,
  isAttemptClosed,
  isAttemptExpired,
} from "../modules/attempts/attemptGuards.js";
import {
  computeContestAttemptDeadline,
  getSectionAllotments,
  normalizeTimingPolicy,
  resolveTimingPolicy,
} from "../shared/utils/timingPolicy.js";
import { TestPolicyEngine } from "../services/core/TestPolicyEngine.js";

const ALL_STATES = Object.values(ATTEMPT_STATES);
const TERMINAL_STATES = [
  ATTEMPT_STATES.COMPLETED,
  ATTEMPT_STATES.AUTO_SUBMITTED,
  ATTEMPT_STATES.EXPIRED,
  ATTEMPT_STATES.REVOKED,
  ATTEMPT_STATES.CANCELLED,
  ATTEMPT_STATES.ABANDONED,
];

describe("Tear PBT — State Transitions & Timing Policy", () => {
  propTest(
    "attempt state machine: terminal states can never transition to any other state",
    property(
      gen.constantFrom(...TERMINAL_STATES),
      gen.constantFrom(...ALL_STATES),
      (fromState, toState) => {
        expect(isValidAttemptTransition(fromState, toState)).toBe(false);
      },
    ),
  );

  propTest(
    "attempt state machine: random action sequences never resurrect a closed attempt",
    property(
      gen.array(gen.constantFrom(...ALL_STATES), {
        minLength: 1,
        maxLength: 15,
      }),
      (sequence, cx) => {
        let state = ATTEMPT_STATES.CREATED;
        let closedSeen = false;
        for (const next of sequence) {
          if (isValidAttemptTransition(state, next)) {
            state = next;
          }
          if (closedSeen) {
            expect(TERMINAL_STATES).toContain(state);
          }
          if (TERMINAL_STATES.includes(state)) {
            closedSeen = true;
          }
        }
        cx.collect(closedSeen ? "reached-terminal" : "stayed-active");
      },
    ),
  );

  propTest(
    "attemptGuards: every CLOSED_ATTEMPT_STATUSES value (any case/whitespace) throws 409",
    property(
      gen.constantFrom(...CLOSED_ATTEMPT_STATUSES),
      gen.constantFrom("", " ", "  "),
      gen.bool(),
      (status, pad, upper) => {
        const formatted = `${pad}${upper ? status.toUpperCase() : status}${pad}`;
        const attempt = { status: formatted, is_completed: false };
        expect(isAttemptClosed(attempt)).toBe(true);
        let thrown = null;
        try {
          assertMutableAttempt(attempt);
        } catch (err) {
          thrown = err;
        }
        expect(thrown).not.toBeNull();
        expect(thrown.statusCode).toBe(409);
      },
    ),
  );

  propTest(
    "attemptGuards: isAttemptExpired is strictly monotone with respect to now",
    property(
      gen.int({ min: 1_700_000_000_000, max: 1_800_000_000_000 }),
      gen.int({ min: -10_000, max: 10_000 }),
      (deadlineMs, offsetMs) => {
        const attempt = {
          status: "in_progress",
          expiresAt: new Date(deadlineMs).toISOString(),
        };
        const now = deadlineMs + offsetMs;
        expect(isAttemptExpired(attempt, now)).toBe(offsetMs > 0);
      },
    ),
  );

  propTest(
    "getSectionAllotments never over-allocates flexible leaves beyond total duration",
    property(
      gen.int({ min: 1, max: 5 }),
      gen.int({ min: 60, max: 7200 }),
      gen.constantFrom("overall", "sectional", "part", "module"),
      (count, totalSeconds, mode) => {
        const sections = Array.from({ length: count }, (_, i) => ({
          id: i + 1,
          name: `Section ${i + 1}`,
          time_limit: 0,
        }));
        const { allotments } = getSectionAllotments(
          sections,
          totalSeconds,
          mode,
        );
        const sum = sections.reduce(
          (acc, s) => acc + allotments[String(s.id)],
          0,
        );
        // Rounding tolerance of at most 1 second per leaf.
        expect(sum).toBeLessThanOrEqual(totalSeconds + count);
        expect(sum).toBeGreaterThanOrEqual(Math.max(0, totalSeconds - count));
      },
    ),
  );

  propTest(
    "computeContestAttemptDeadline never extends past durationSeconds or contestEnd",
    property(
      gen.int({ min: 1_700_000_000_000, max: 1_700_100_000_000 }),
      gen.int({ min: 60, max: 7200 }),
      gen.int({ min: 10, max: 10_000 }),
      (startMs, durationSeconds, contestOffsetSeconds) => {
        const startedAt = new Date(startMs).toISOString();
        const contestEnd = new Date(
          startMs + contestOffsetSeconds * 1000,
        ).toISOString();
        const deadline = computeContestAttemptDeadline({
          startedAt,
          durationSeconds,
          contestEnd,
        });
        expect(deadline).not.toBeNull();
        expect(deadline.getTime()).toBeLessThanOrEqual(
          startMs + durationSeconds * 1000,
        );
        expect(deadline.getTime()).toBeLessThanOrEqual(
          startMs + contestOffsetSeconds * 1000,
        );
      },
    ),
  );

  propTest(
    "normalizeTimingPolicy preserves legacy hasSectionalTiming=true override",
    property(gen.constantFrom(undefined, null, "overall"), (mode) => {
      const policy = normalizeTimingPolicy({
        hasSectionalTiming: true,
        ...(mode !== undefined ? { mode } : {}),
      });
      expect(policy.mode).toBe("sectional");
      const resolved = resolveTimingPolicy(
        { hasSectionalTiming: true, duration: 60 },
        [],
      );
      expect(resolved.hasSectionalTiming).toBe(true);
    }),
  );

  propTest(
    "TestPolicyEngine: suspended users never gain admin or pro entitlement",
    property(
      gen.constantFrom("admin", "student", "user"),
      gen.bool(),
      gen.constantFrom("pro_yearly", "pro_monthly", "test_series", ""),
      (role, isPro, passType) => {
        const res = TestPolicyEngine.resolveUserEntitlement({
          role,
          isAdmin: role === "admin",
          isPro,
          passType,
          isSuspended: true,
        });
        expect(res.isSuspended).toBe(true);
        expect(res.isAdmin).toBe(false);
        expect(res.isPro).toBe(false);
        expect(res.effectivePlan).toBe("SUSPENDED");
      },
    ),
  );

  propTest(
    "TestPolicyEngine: explicit free test flags always override isPro/price",
    property(gen.bool(), gen.int({ min: 0, max: 999 }), (isPro, price) => {
      expect(TestPolicyEngine.isTestPro({ isFree: true, isPro, price })).toBe(
        false,
      );
      expect(TestPolicyEngine.isTestPro({ type: "free", isPro, price })).toBe(
        false,
      );
      expect(
        TestPolicyEngine.isTestPro({ accessType: "FREE", isPro, price }),
      ).toBe(false);
    }),
  );
});
