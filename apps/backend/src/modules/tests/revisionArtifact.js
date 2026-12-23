import { createHash } from "node:crypto";

/** Experimental staging-only writer. Pinned readers remain available if disabled. */
export const artifactWriteEnabled = () =>
  process.env.TRSTPREP_REVISION_ARTIFACTS === "true";

const contentKeys = [
  "questionTextHi",
  "question_text_hi",
  "explanationHi",
  "explanation_hi",
  "passage",
  "passageContentHi",
  "directions",
  "directionsHi",
  "directions_hi",
  "passageTitle",
];
const privateMetadata = [
  "answerKey",
  "answerOptionIds",
  "answerKeyRevisionId",
  "explanationHi",
  "explanation_hi",
  "solutionImageUrl",
  "reviewSpeedGuidance",
];
const pick = (m) =>
  Object.fromEntries(
    contentKeys.filter((k) => Object.hasOwn(m ?? {}, k)).map((k) => [k, m[k]]),
  );
const omit = (m, keys) =>
  Object.fromEntries(
    Object.entries(m ?? {}).filter(([k]) => !keys.includes(k)),
  );
const digest = (v) =>
  createHash("sha256").update(JSON.stringify(v)).digest("hex");
const qBody = (r) => ({
  text: r.text,
  explanation: r.explanation,
  metadata: pick(r.metadata),
});
const pBody = (r) => ({
  title: r.title,
  content: r.content,
  content_hi: r.content_hi,
  metadata: r.metadata,
});
export const validArtifactIdentity = (v) =>
  (typeof v === "number" || (typeof v === "string" && /^[1-9]\d*$/.test(v))) &&
  Number.isSafeInteger(Number(v)) &&
  Number(v) > 0 &&
  Number(v) <= 2147483647;
const shaOk = (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);

export const artifactError = () =>
  Object.assign(new Error("Pinned test question artifact is unavailable"), {
    code: "REVISION_UNAVAILABLE",
    status: 409,
  });

/** Called inside the authorized prepare transaction. Caller may cache only after COMMIT. */
export async function registerRevisionArtifact(
  client,
  revisionId,
  questionRows,
  passageRows,
) {
  if (
    !artifactWriteEnabled() ||
    !revisionId ||
    !Array.isArray(questionRows) ||
    !questionRows.length ||
    !Array.isArray(passageRows)
  )
    return null;
  const body = {
    questionBodies: questionRows.map(qBody),
    passageBodies: passageRows.map(pBody),
  };
  const serialized = JSON.stringify(body);
  if (Buffer.byteLength(serialized) > 2 * 1024 * 1024) return null;
  const { rows } = await client.query(
    `WITH x AS MATERIALIZED (
      SELECT $1::uuid AS revision_id, $2::jsonb AS body,
        encode(sha256(convert_to(jsonb_build_array($1::uuid,$2::jsonb)::text,'UTF8')),'hex') AS artifact_hash
    ), ins AS (
      INSERT INTO public.assessment_revision_artifacts(artifact_hash,revision_id,body)
      SELECT artifact_hash,revision_id,body FROM x ON CONFLICT DO NOTHING
    ) SELECT artifact_hash FROM x`,
    [revisionId, serialized],
  );
  const hash = rows[0]?.artifact_hash;
  if (!shaOk(hash)) throw artifactError();
  return {
    hash,
    revisionId: String(revisionId),
    questions: body.questionBodies.map(digest),
    passages: passageRows.map((r, i) => ({
      key: r.passage_key,
      digest: digest(body.passageBodies[i]),
    })),
  };
}

/** Exact body/placement checks before choosing the warm writer; no partial pins. */
export function artifactManifest(
  prepared,
  revisionId,
  questionRows,
  passageRows,
) {
  if (
    !artifactWriteEnabled() ||
    !shaOk(prepared?.hash) ||
    prepared.revisionId !== String(revisionId) ||
    !Array.isArray(prepared.questions) ||
    !Array.isArray(prepared.passages) ||
    !Array.isArray(questionRows) ||
    !Array.isArray(passageRows) ||
    prepared.questions.length !== questionRows.length ||
    prepared.passages.length !== passageRows.length
  )
    return null;
  const seen = new Set(),
    passageIndex = new Map(
      prepared.passages.map((r, i) => [r.key, { ...r, i }]),
    );
  if (passageIndex.size !== prepared.passages.length) return null;
  const qs = [];
  for (const r of questionRows) {
    const n = r.content_ordinal;
    if (
      !Number.isSafeInteger(n) ||
      n < 0 ||
      seen.has(n) ||
      prepared.questions[n] !== digest(qBody(r))
    )
      return null;
    seen.add(n);
    const { text: _text, explanation: _explanation, metadata, ...rest } = r;
    qs.push({ ...rest, metadata: omit(metadata, contentKeys) });
  }
  const ps = [],
    seenP = new Set();
  for (const r of passageRows) {
    const p = passageIndex.get(r.passage_key);
    if (!p || seenP.has(p.i) || p.digest !== digest(pBody(r))) return null;
    seenP.add(p.i);
    const {
      title: _title,
      content: _content,
      content_hi: _hi,
      metadata: _meta,
      ...rest
    } = r;
    ps.push({ ...rest, content_ordinal: p.i });
  }
  return { hash: prepared.hash, questions: qs, passages: ps };
}

/**
 * Call only after the existing route has authorized this exact attempt.
 * RLS additionally constrains the scoped reader when the runtime role is used.
 * Query excludes review fields for delivery; JS strips them defensively too.
 */
export async function readRevisionArtifactRows(
  db,
  id,
  hash,
  { deliveryOnly = false, ownerId, testId } = {},
) {
  if (
    (hash != null && !shaOk(hash)) ||
    !validArtifactIdentity(ownerId) ||
    !validArtifactIdentity(testId)
  )
    throw artifactError();
  const { rows } = await db.query(
    `WITH pinned AS MATERIALIZED (
      SELECT a.id,a.metadata,ar.body
      FROM public.attempts a JOIN public.assessment_revision_artifacts ar
        ON ar.artifact_hash=a.artifact_hash AND ar.revision_id=a.test_revision_id
      WHERE a.id=$1 AND ($2::text IS NULL OR a.artifact_hash=$2) AND a.user_id=$5 AND a.test_id=$6 AND a.is_deleted IS NOT TRUE
    )
    SELECT 'artifact' kind,CASE WHEN $3 THEN jsonb_set(body,'{questionBodies}',(
      SELECT jsonb_agg((q.v-'explanation')||jsonb_build_object('metadata',(q.v->'metadata')-ARRAY['explanationHi','explanation_hi']) ORDER BY q.ord)
      FROM jsonb_array_elements(body->'questionBodies') WITH ORDINALITY AS q(v,ord)
    )) ELSE body END payload,metadata attempt_meta FROM pinned
    UNION ALL SELECT 'question',CASE WHEN $3 THEN
      (to_jsonb(q)-ARRAY['correct_answer','explanation'])||jsonb_build_object('metadata',q.metadata-$4::text[])
      ELSE to_jsonb(q) END,NULL::jsonb FROM public.attempt_question_snapshots q JOIN pinned p ON p.id=q.attempt_id
    UNION ALL SELECT 'passage',to_jsonb(p),NULL::jsonb FROM public.attempt_passage_snapshots p JOIN pinned a ON a.id=p.attempt_id`,
    [
      id,
      hash ?? null,
      deliveryOnly,
      privateMetadata,
      Number(ownerId),
      Number(testId),
    ],
  );
  const artifacts = rows.filter((r) => r.kind === "artifact");
  if (artifacts.length !== 1) throw artifactError();
  const { payload: body, attempt_meta: meta } = artifacts[0];
  const questions = rows
    .filter((r) => r.kind === "question")
    .map((r) => r.payload);
  const passages = rows
    .filter((r) => r.kind === "passage")
    .map((r) => r.payload);
  if (
    !Array.isArray(body?.questionBodies) ||
    !Array.isArray(body?.passageBodies) ||
    !questions.length ||
    questions.length !== body.questionBodies.length ||
    questions.length !== Number(meta?.questionSnapshotCount) ||
    passages.length !== body.passageBodies.length
  )
    throw artifactError();
  const merge = (rs, bodies, isQuestion) => {
    const seen = new Set();
    return rs.map(({ content_ordinal, ...r }) => {
      const b = bodies[content_ordinal];
      if (!Number.isInteger(content_ordinal) || seen.has(content_ordinal) || !b)
        throw artifactError();
      seen.add(content_ordinal);
      if (!isQuestion) return { ...r, ...b };
      const metadata = { ...b.metadata, ...r.metadata };
      if (deliveryOnly) {
        const { correct_answer: _correct, explanation: _exp, ...safe } = r;
        return {
          ...safe,
          text: b.text,
          metadata: omit(metadata, privateMetadata),
        };
      }
      return { ...r, text: b.text, explanation: b.explanation, metadata };
    });
  };
  const qr = merge(questions, body.questionBodies, true).sort(
    (a, b) =>
      a.order_index - b.order_index ||
      a.question_number - b.question_number ||
      a.id - b.id,
  );
  const pr = merge(passages, body.passageBodies, false);
  const keys = new Set(pr.map((p) => p.passage_key));
  if (
    keys.size !== pr.length ||
    qr.some(
      (q) =>
        q.metadata?.snapshotFormat !== 2 ||
        (q.metadata.passageKey != null && !keys.has(q.metadata.passageKey)),
    )
  )
    throw artifactError();
  return { questions: qr, passages: pr };
}
