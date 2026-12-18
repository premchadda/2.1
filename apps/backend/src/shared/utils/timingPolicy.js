/**
 * Timing and navigation policy for tests.
 *
 * One normalized policy describes:
 * - which level owns the countdown (overall, section, part, module, session)
 * - whether navigation is free, forward-only or locked
 * - whether sections auto-submit and whether unused time carries forward
 *
 * Stored in `tests.timing_config` (JSONB) so every existing key keeps working.
 * The legacy `hasSectionalTiming` boolean stays authoritative when no mode was
 * explicitly chosen by an administrator.
 */

export const TIMING_MODES = [
  "overall",
  "sectional",
  "part",
  "module",
  "session",
  "mixed",
  "untimed",
  "custom",
];

export const NAVIGATION_MODES = ["free", "forward_only", "locked"];

export const MAX_CUMULATIVE_PAUSE_SECONDS = 900;

const resolvePausedSeconds = (pauseArg) => {
  const raw =
    pauseArg && typeof pauseArg === "object"
      ? pauseArg.pausedSeconds
      : pauseArg;
  return Math.max(0, Number(raw) || 0);
};

// Level whose timer is displayed for a given mode.
export const MODE_LEVEL = {
  overall: null,
  sectional: "section",
  part: "part",
  module: "module",
  session: "session",
  mixed: null,
  untimed: null,
  custom: null,
};

const positiveInt = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const bool = (value, fallback) =>
  value === undefined || value === null ? fallback : Boolean(value);

export const normalizeTimingPolicy = (input = {}) => {
  const raw =
    input && typeof input === "object" && !Array.isArray(input) ? input : {};
  // The legacy boolean was the only switch exposed in the admin UI, so it
  // wins over an untouched "overall" mode.
  const mode =
    raw.hasSectionalTiming === true && (!raw.mode || raw.mode === "overall")
      ? "sectional"
      : TIMING_MODES.includes(raw.mode)
        ? raw.mode
        : "overall";
  const navigationMode = NAVIGATION_MODES.includes(raw.navigationMode)
    ? raw.navigationMode
    : "free";
  return {
    mode,
    navigationMode,
    autoSubmit: bool(raw.autoSubmit, true),
    autoMoveNextSection: bool(raw.autoMoveNextSection, false),
    sectionTimeShared: bool(raw.sectionTimeShared, false),
    carryForwardTime: bool(raw.carryForwardTime, false),
    allowBackwardNavigation: bool(
      raw.allowBackwardNavigation,
      navigationMode !== "forward_only" && navigationMode !== "locked",
    ),
    showTimer: bool(raw.showTimer, mode !== "untimed"),
  };
};

// True when the policy runs more than one timer.
export const isSectionalTiming = (policy) =>
  Boolean(policy) &&
  ["sectional", "part", "module", "session", "mixed", "custom"].includes(
    policy.mode,
  );

/**
 * Allotted seconds per section id AND per section name.
 *
 * A node's own time_limit (or duration in minutes) is authoritative. Leaves
 * without their own time split the nearest timed ancestor evenly; with no
 * timed ancestor they split the test duration. Ancestors report the sum of
 * their leaves so a client timer keyed by either level validates.
 */
export const getSectionAllotments = (
  sections = [],
  totalDurationSeconds = 0,
  mode = "overall",
) => {
  const nodes = new Map();
  for (const section of sections || []) {
    const id = Number(section?.id ?? section?.sectionId ?? section?.section_id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const rawParent = section.parent_id ?? section.parentId ?? null;
    const directSeconds =
      positiveInt(section.time_limit ?? section.timeLimit) ??
      (positiveInt(section.duration) ?? 0) * 60;
    nodes.set(id, {
      id,
      name: section.name || section.title || section.subject || null,
      parentId: rawParent == null ? null : Number(rawParent),
      level:
        section.component_level ??
        section.componentLevel ??
        (rawParent == null ? "section" : null),
      directSeconds,
      children: [],
    });
  }

  for (const node of nodes.values()) {
    const parent = node.parentId != null ? nodes.get(node.parentId) : null;
    if (parent) parent.children.push(node);
  }

  const countLeaves = (node) =>
    node.children.length
      ? node.children.reduce((sum, child) => sum + countLeaves(child), 0)
      : 1;

  const leafSeconds = new Map();
  // A subtree splits whatever its parent leaves after explicit child times:
  // timed children keep their own limit, the rest share the remainder evenly
  // by leaf count. This never over-allocates the paper's duration.
  const allocate = (node, pool) => {
    if (!node.children.length) {
      leafSeconds.set(node.id, pool > 0 ? Math.max(0, Math.round(pool)) : 0);
      return;
    }
    const fixed = node.children.filter((child) => child.directSeconds > 0);
    const flexible = node.children.filter((child) => child.directSeconds <= 0);
    const fixedSum = fixed.reduce((sum, child) => sum + child.directSeconds, 0);
    for (const child of fixed) allocate(child, child.directSeconds);
    if (!flexible.length) return;
    const remaining = Math.max(0, pool - fixedSum);
    const flexibleLeaves =
      flexible.reduce((sum, child) => sum + countLeaves(child), 0) || 1;
    for (const child of flexible) {
      allocate(child, (remaining * countLeaves(child)) / flexibleLeaves);
    }
  };

  const roots = [...nodes.values()].filter(
    (node) => node.parentId == null || !nodes.has(node.parentId),
  );
  const fixedRoots = roots.filter((root) => root.directSeconds > 0);
  const flexibleRoots = roots.filter((root) => root.directSeconds <= 0);
  const fixedRootSum = fixedRoots.reduce(
    (sum, root) => sum + root.directSeconds,
    0,
  );
  const rootRemaining = Math.max(0, totalDurationSeconds - fixedRootSum);
  const flexibleLeaves =
    flexibleRoots.reduce((sum, root) => sum + countLeaves(root), 0) || 1;
  for (const root of fixedRoots) allocate(root, root.directSeconds);
  for (const root of flexibleRoots) {
    allocate(root, (rootRemaining * countLeaves(root)) / flexibleLeaves);
  }

  const secondsOf = (node) =>
    node.children.length
      ? node.children.reduce((sum, child) => sum + secondsOf(child), 0)
      : (leafSeconds.get(node.id) ?? 0);

  const allotments = {};
  for (const node of nodes.values()) {
    const seconds = secondsOf(node);
    allotments[String(node.id)] = seconds;
    if (node.name) allotments[node.name] = seconds;
  }

  const level = MODE_LEVEL[mode];
  const units = [...nodes.values()]
    .filter((node) =>
      level
        ? node.level === level
        : mode === "mixed" || mode === "custom"
          ? node.directSeconds > 0
          : !node.children.length,
    )
    .map((node) => ({
      sectionId: node.id,
      name: node.name,
      level: node.level,
      seconds: secondsOf(node),
    }));

  return { allotments, units };
};

/** Stored configuration + sections -> the policy delivered to the client. */
export const resolveTimingPolicy = (test = {}, sections = []) => {
  const policy = normalizeTimingPolicy(
    test.timing_config ?? test.timingConfig ?? test,
  );
  const durationSeconds = (positiveInt(test.duration) ?? 60) * 60;
  const { allotments, units } =
    policy.mode === "untimed"
      ? { allotments: {}, units: [] }
      : getSectionAllotments(sections, durationSeconds, policy.mode);
  return {
    ...policy,
    hasSectionalTiming: isSectionalTiming(policy),
    durationSeconds,
    sectionAllotments: allotments,
    units,
  };
};

/** Stable key for a timing unit (section id when present, else name). */
export const getTimingUnitKey = (unit) =>
  String(unit?.sectionId ?? unit?.name ?? "");

const timestampMs = (value) => (value ? new Date(value).getTime() : NaN);
const deadlineFromStartMs = (startedAt, seconds) =>
  timestampMs(startedAt) + Number(seconds) * 1000;

/** Contest time never extends the learner's own allotted attempt time. */
export const computeContestAttemptDeadline = ({
  startedAt,
  durationSeconds,
  contestEnd,
}) => {
  const deadlineMs = Math.min(
    ...[
      timestampMs(contestEnd),
      Number(durationSeconds) > 0
        ? deadlineFromStartMs(startedAt, durationSeconds)
        : NaN,
    ].filter(Number.isFinite),
  );
  const deadline = new Date(deadlineMs);
  return Number.isFinite(deadline.getTime()) ? deadline : null;
};

/**
 * Server-side deadlines for every timing unit. Starts come from the
 * server-recorded sectionStarts map (attempt metadata); units without a
 * recorded start have no deadline yet and never report expired. The overall
 * timer always starts at attempt creation.
 */
export const computeSectionDeadlines = (
  policy,
  attemptStartedAt,
  sectionStarts = {},
  now = new Date(),
  pausedSeconds = 0,
) => {
  if (!policy || policy.mode === "untimed") return [];
  const nowMs = new Date(now).getTime();
  const safePaused = resolvePausedSeconds(pausedSeconds);
  const units = Array.isArray(policy.units) ? policy.units : [];
  if (policy.mode === "overall" || !units.length) {
    const seconds = policy.durationSeconds || 0;
    const deadlineMs = deadlineFromStartMs(
      attemptStartedAt,
      seconds + safePaused,
    );
    return [
      {
        key: "overall",
        sectionId: null,
        name: "Overall",
        level: null,
        seconds,
        startedAt: attemptStartedAt || null,
        deadlineAt: Number.isFinite(deadlineMs)
          ? new Date(deadlineMs).toISOString()
          : null,
        expired:
          Number.isFinite(deadlineMs) &&
          Number.isFinite(nowMs) &&
          nowMs > deadlineMs,
        remainingSeconds:
          Number.isFinite(deadlineMs) && Number.isFinite(nowMs)
            ? Math.max(0, Math.round((deadlineMs - nowMs) / 1000))
            : seconds,
      },
    ];
  }
  return units.map((unit) => {
    const key = getTimingUnitKey(unit);
    const startedAt =
      sectionStarts?.[key] || sectionStarts?.[unit.name] || null;
    const deadlineMs = deadlineFromStartMs(
      startedAt,
      (unit.seconds || 0) + safePaused,
    );
    return {
      key,
      sectionId: unit.sectionId ?? null,
      name: unit.name,
      level: unit.level,
      seconds: unit.seconds || 0,
      startedAt,
      deadlineAt: Number.isFinite(deadlineMs)
        ? new Date(deadlineMs).toISOString()
        : null,
      expired:
        Number.isFinite(deadlineMs) &&
        Number.isFinite(nowMs) &&
        nowMs > deadlineMs,
      remainingSeconds:
        Number.isFinite(deadlineMs) && Number.isFinite(nowMs)
          ? Math.max(0, Math.round((deadlineMs - nowMs) / 1000))
          : unit.seconds || 0,
    };
  });
};

/**
 * Per-unit elapsed seconds measured from server-recorded starts: each unit
 * ends where the next started unit begins; the last ends at submission.
 * Optional `pausedSeconds` is credited without exceeding total pause time
 * (deducted from the last/active unit backwards so no unit goes negative).
 */
export const computeServerSectionElapsed = (
  policy,
  sectionStarts = {},
  submittedAt = new Date(),
  pausedSeconds = 0,
) => {
  const elapsed = {};
  if (!policy || !sectionStarts || typeof sectionStarts !== "object") {
    return elapsed;
  }
  const entries = Object.entries(sectionStarts)
    .map(([key, iso]) => ({ key, ms: new Date(iso).getTime() }))
    .filter((e) => Number.isFinite(e.ms))
    .sort((a, b) => a.ms - b.ms);
  const submitMs = new Date(submittedAt).getTime();
  entries.forEach((entry, i) => {
    const endMs = i + 1 < entries.length ? entries[i + 1].ms : submitMs;
    elapsed[entry.key] = Math.max(0, Math.round((endMs - entry.ms) / 1000));
  });
  let remainingPause = resolvePausedSeconds(pausedSeconds);
  for (let i = entries.length - 1; i >= 0 && remainingPause > 0; i--) {
    const key = entries[i].key;
    const credit = Math.min(elapsed[key], remainingPause);
    elapsed[key] -= credit;
    remainingPause -= credit;
  }
  return elapsed;
};

/** First unit whose server-measured elapsed exceeds its allotment, or null. */
export const validateServerSectionTimers = (
  policy,
  sectionStarts = {},
  tolerance = 10,
  now = new Date(),
  pausedSeconds = 0,
) => {
  if (!isSectionalTiming(policy)) return null;
  const elapsed = computeServerSectionElapsed(
    policy,
    sectionStarts,
    now,
    pausedSeconds,
  );
  return validateSectionTimers(policy, elapsed, tolerance);
};

const unitIndexOf = (policy, unitKey) => {
  const units = Array.isArray(policy?.units) ? policy.units : [];
  const target = String(unitKey);
  return units.findIndex(
    (unit) =>
      getTimingUnitKey(unit) === target ||
      String(unit.name || "").toLowerCase() === target.toLowerCase(),
  );
};

/**
 * Navigation gate for section starts, evaluated against server-recorded
 * starts. free: always allowed. forward_only: cannot (re)start an earlier
 * unit than the furthest started. locked: like forward_only, plus the
 * current (furthest) unit may re-enter (refresh/resume) but earlier units
 * are sealed.
 */
export const resolveSectionStart = (policy, meta = {}, unitKey) => {
  const starts = meta?.sectionStarts || {};
  const index = unitIndexOf(policy, unitKey);
  if (index < 0) {
    return index === -1 && policy?.units?.length
      ? { allowed: false, reason: "UNKNOWN_SECTION", index }
      : { allowed: true, index };
  }
  const startedIndexes = (policy.units || [])
    .map((unit, i) => i)
    .filter((i) => {
      const key = getTimingUnitKey(policy.units[i]);
      return Boolean(starts[key] || starts[policy.units[i].name]);
    });
  const maxStarted = startedIndexes.length ? Math.max(...startedIndexes) : -1;
  const navigationMode = policy?.navigationMode || "free";
  if (navigationMode === "forward_only" && index < maxStarted) {
    return { allowed: false, reason: "BACKWARD_NAVIGATION_DISABLED", index };
  }
  if (navigationMode === "locked" && index < maxStarted) {
    return { allowed: false, reason: "SECTION_LOCKED", index };
  }
  return { allowed: true, index };
};

/** Derive per-unit lifecycle states from policy + recorded starts. */
export const deriveSectionStates = (
  policy,
  meta = {},
  now = new Date(),
  { completed = false, pausedSeconds } = {},
) => {
  const starts = meta?.sectionStarts || {};
  const effectivePaused = resolvePausedSeconds(
    pausedSeconds ?? meta?.pausedSeconds ?? meta?.cumulativePauseDuration ?? 0,
  );
  const deadlines = computeSectionDeadlines(
    policy,
    meta?.attemptStartedAt || null,
    starts,
    now,
    effectivePaused,
  );
  const startedEntries = Object.entries(starts)
    .map(([key, iso]) => ({ key, ms: new Date(iso).getTime() }))
    .filter((e) => Number.isFinite(e.ms))
    .sort((a, b) => a.ms - b.ms);
  const lastStartedKey = startedEntries.length
    ? startedEntries[startedEntries.length - 1].key
    : null;
  const activeKey = meta?.currentSectionKey || lastStartedKey;
  const states = {};
  for (const d of deadlines) {
    const started = Boolean(d.startedAt);
    if (completed) states[d.key] = started ? "completed" : "pending";
    else if (d.expired) states[d.key] = "expired";
    else if (!started) states[d.key] = "pending";
    else if (d.key === activeKey) states[d.key] = "active";
    else states[d.key] = "completed";
  }
  return states;
};

/**
 * Apply a section start to attempt metadata (pure): records the first start
 * per unit and recomputes persisted section states. Returns new metadata.
 */
export const applySectionStart = (
  meta = {},
  policy,
  unitKey,
  nowIso,
  { pausedSeconds } = {},
) => {
  const starts = { ...(meta?.sectionStarts || {}) };
  if (!starts[unitKey]) starts[unitKey] = nowIso;
  const isTransition = meta?.currentSectionKey !== unitKey;
  const next = {
    ...(meta && typeof meta === "object" ? meta : {}),
    sectionStarts: starts,
    currentSectionKey: unitKey,
    lastSectionStartedAt: isTransition
      ? nowIso
      : meta?.lastSectionStartedAt || starts[unitKey] || nowIso,
  };
  next.sectionStates = deriveSectionStates(
    policy,
    { ...next, attemptStartedAt: meta?.attemptStartedAt || null },
    new Date(nowIso),
    { pausedSeconds },
  );
  return next;
};

/** Overall deadline check against the server clock (with pause credit). */
export const isOverallExpired = (
  policy,
  attemptStartedAt,
  { pausedSeconds = 0, toleranceSeconds = 30, now = new Date() } = {},
) => {
  if (!policy || policy.mode === "untimed" || !attemptStartedAt) return false;
  const startMs = new Date(attemptStartedAt).getTime();
  if (!Number.isFinite(startMs)) return false;
  const elapsed = Math.max(
    0,
    Math.floor((new Date(now).getTime() - startMs) / 1000) -
      Math.max(0, Number(pausedSeconds) || 0),
  );
  const allowed = (policy.durationSeconds || 0) + (toleranceSeconds || 0);
  return elapsed > allowed;
};

/** First timer that exceeded its allotment, or null. */
export const validateSectionTimers = (policy, timers = {}, tolerance = 10) => {
  if (!isSectionalTiming(policy) || !timers || typeof timers !== "object") {
    return null;
  }
  for (const [key, elapsed] of Object.entries(timers)) {
    const seconds = Number(elapsed);
    if (!Number.isFinite(seconds)) continue;
    const allowed = policy.sectionAllotments?.[key];
    // No configured allotment means no check (legacy sections without time).
    if (allowed === undefined || allowed <= 0) continue;
    if (seconds > allowed + tolerance) {
      return { sectionId: key, elapsed: seconds, allowed };
    }
  }
  return null;
};
