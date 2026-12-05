import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const format = "trstprep-question-bank";
const formatVersion = 1;
const maxPayloadBytes = 50 * 1024 * 1024;
const maxPackageBytes = 128 * 1024 * 1024;
const stableAssetId = /^[0-9A-Za-z][0-9A-Za-z_.-]{0,99}$/;
const mediaName = /^[0-9A-Za-z][0-9A-Za-z_.-]{0,119}$/;
const strictBase64 = /^[A-Za-z0-9+/]+={0,2}$/;
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const object = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const token = (value) =>
  typeof value === "number" || typeof value === "string"
    ? String(value).trim()
    : "";
const extensionByMime = new Map([
  ["image/png", [".png"]],
  ["image/jpeg", [".jpg", ".jpeg"]],
  ["image/webp", [".webp"]],
  ["image/gif", [".gif"]],
  ["application/pdf", [".pdf"]],
]);

function parseJson(bytes, label) {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    throw new Error(`${label} must contain valid UTF-8 JSON`);
  }
}

function inspectPaper(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > maxPayloadBytes) {
    throw new Error(
      "Paper must be a byte buffer within the existing 50 MB import limit",
    );
  }
  const paper = parseJson(bytes, "Paper");
  if (
    !object(paper) ||
    typeof paper.title !== "string" ||
    !paper.title.trim() ||
    !Array.isArray(paper.sections) ||
    !paper.sections.length
  ) {
    throw new Error(
      "Expected one full-test JSON object with a title and nonempty sections",
    );
  }
  const paperId = token(paper.officialPaperId ?? paper.official_paper_id);
  if (!paperId || paperId.length > 100)
    throw new Error("An official paper ID of 1–100 characters is required");
  const issues = [];
  const mediaReferences = [];
  const ids = new Set();
  const warning = (code, location) => issues.push({ code, location });
  const { sections, ...paperMetadata } = paper;
  collectMedia(paperMetadata, "paper", mediaReferences, warning);
  for (const key of [
    "duration",
    "totalQuestions",
    "totalMarks",
    "examCategoryId",
    "examId",
    "stageId",
    "testSeriesId",
    "categoryId",
  ]) {
    if (paper[key] == null || paper[key] === "")
      warning("missing-import-field", key);
  }
  for (const [s, section] of sections.entries()) {
    const location = `sections[${s}]`;
    if (
      !object(section) ||
      typeof section.name !== "string" ||
      !section.name.trim() ||
      !Array.isArray(section.questions) ||
      !section.questions.length
    ) {
      throw new Error(
        `Expected a section name and nonempty questions at ${location}`,
      );
    }
    const { questions, ...sectionMetadata } = section;
    collectMedia(sectionMetadata, location, mediaReferences, warning);
    if (!section.subjectId)
      warning("missing-import-field", `${location}.subjectId`);
    for (const [q, question] of questions.entries()) {
      const item = `${location}.questions[${q}]`;
      if (!object(question))
        throw new Error(`Expected a question object at ${item}`);
      const id = token(
        question.officialQuestionId ??
          question.official_question_id ??
          question.externalQuestionId ??
          question.external_question_id ??
          question.id,
      );
      if (!id || id.length > 100 || ids.has(id)) {
        throw new Error(
          `Expected a unique official question ID of 1–100 characters at ${item}`,
        );
      }
      ids.add(id);
      const rawText = question.text?.en ?? question.question;
      const textHi =
        question.text?.hi ??
        question.text?.hn ??
        question.text?.hin ??
        question.question_text_hi;
      if (
        ![rawText, textHi].some(
          (value) => typeof value === "string" && value.trim().length >= 3,
        )
      ) {
        warning("question-text-may-be-skipped", item);
      }
      const type = String(
        question.questionType ??
          question.question_type ??
          question.type ??
          "mcq",
      ).toLowerCase();
      if (!question.questionType && (question.question_type || question.type)) {
        warning("question-type-alias-may-default-to-mcq", item);
      }
      const options = question.options_bilingual?.en ?? question.options;
      const hiOptions =
        question.options_bilingual?.hi ??
        question.options_bilingual?.hn ??
        question.options_hi;
      if (
        Array.isArray(hiOptions) &&
        hiOptions.length &&
        !Array.isArray(question.options_bilingual?.hi) &&
        !Array.isArray(question.options_bilingual?.hn) &&
        !Array.isArray(question.options_bilingual?.hin)
      ) {
        warning("hindi-options-may-be-omitted-by-importer", item);
      }
      if (
        Array.isArray(options) &&
        options.some((value) => typeof value !== "string")
      ) {
        warning("structured-options-may-be-flattened-by-importer", item);
      }
      if (
        Array.isArray(options) &&
        Array.isArray(hiOptions) &&
        hiOptions.length !== options.length
      ) {
        warning("bilingual-option-count-mismatch", item);
      }
      const key =
        question.correctAnswer ??
        question.correct_answer ??
        question.correctOption ??
        question.correct_option ??
        question.correct_option_id ??
        question.answer;
      if (
        ["msq", "numeric", "numerical", "descriptive"].includes(type) ||
        Array.isArray(key)
      ) {
        warning("answer-type-requires-separate-import-verification", item);
      } else if (!validChoiceKey(key, options, question.correct_option_id)) {
        warning("missing-or-invalid-choice-answer", item);
      }
      if (
        question.optionIds ||
        question.option_ids ||
        question.questionRevisionId ||
        question.answerKeyRevisionId ||
        question.questionNumber ||
        question.question_number ||
        question.publicId ||
        question.public_id
      ) {
        warning(
          "option-revision-or-display-identifiers-may-be-reassigned-by-importer",
          item,
        );
      }
      if (
        (question.explanationHi ||
          question.explanation_hi ||
          question.solutionHi ||
          question.solution_hi) &&
        !question.solution_bilingual?.hi &&
        !question.solution_bilingual?.hn &&
        !question.solution_bilingual?.hin
      ) {
        warning("hindi-explanation-may-be-omitted-by-importer", item);
      }
      collectMedia(question, item, mediaReferences, warning);
    }
  }
  if (
    paper.totalQuestions != null &&
    Number(paper.totalQuestions) !== ids.size
  ) {
    warning("declared-question-count-mismatch", "totalQuestions");
  }
  return { paperId, questionCount: ids.size, issues, mediaReferences };
}

function validChoiceKey(key, options, indexed) {
  if (
    !Array.isArray(options) ||
    options.length < 2 ||
    key == null ||
    key === ""
  )
    return false;
  if (typeof indexed === "number")
    return (
      Number.isInteger(indexed) && indexed >= 0 && indexed < options.length
    );
  const str = token(key).toUpperCase();
  if (!str) return false;
  if (/^[A-F]$/.test(str)) return str.charCodeAt(0) - 65 < options.length;
  if (/^OPTION[1-4]$/.test(str)) return Number(str.at(-1)) <= options.length;
  if (/^\d+$/.test(str)) return Number(str) <= options.length;
  return options.some(
    (value) => typeof value === "string" && value.trim().toUpperCase() === str,
  );
}

function collectMedia(value, location, references, warning) {
  if (!value || typeof value !== "object") return;
  const pending = [[value, location]];
  while (pending.length) {
    const [node, loc] = pending.pop();
    if (object(node) && (node.assetId != null || node.asset_id != null)) {
      const assetId = token(node.assetId ?? node.asset_id);
      const versionId = token(
        node.assetVersionId ??
          node.asset_version_id ??
          node.versionId ??
          node.version_id,
      );
      if (stableAssetId.test(assetId) && stableAssetId.test(versionId)) {
        references.push({ assetId, versionId, location: loc });
      } else {
        warning("unversioned-media-reference", loc);
      }
    }
    for (const [key, child] of Object.entries(node)) {
      const field = /^[A-Za-z0-9_]{1,40}$/.test(key) ? key : "[field]";
      const next = `${loc}.${field}`;
      if (
        /^(image(?:url|assetid)?|solutionimage(?:url)?|mediaurl|asseturl|image_url|image_asset_id|banner|thumbnail)$/i.test(
          key,
        ) &&
        child
      ) {
        warning("legacy-media-reference-requires-reconciliation", next);
      }
      if (
        typeof child === "string" &&
        /(?:<img\b|!\[[^\]]*\]\()/i.test(child)
      ) {
        warning("embedded-media-requires-reconciliation", next);
      } else if (child && typeof child === "object") {
        pending.push([child, next]);
      }
    }
  }
}

function detectsMime(bytes) {
  if (
    bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  )
    return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
    return "image/jpeg";
  if (
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP"
  )
    return "image/webp";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6)))
    return "image/gif";
  if (bytes.toString("ascii", 0, 5) === "%PDF-") return "application/pdf";
  return undefined;
}

function inspectMedia(media, seen, filenames) {
  const { assetId, versionId, fileName, mimeType, bytes } = media;
  if (
    typeof assetId !== "string" ||
    typeof versionId !== "string" ||
    !stableAssetId.test(assetId) ||
    !stableAssetId.test(versionId) ||
    typeof fileName !== "string" ||
    !mediaName.test(fileName) ||
    /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(fileName) ||
    !extensionByMime
      .get(mimeType)
      ?.includes(path.extname(fileName).toLowerCase())
  ) {
    throw new Error(
      "Asset ID, version, safe basename, and supported MIME/extension are required",
    );
  }
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length > maxPayloadBytes ||
    detectsMime(bytes) !== mimeType
  ) {
    throw new Error(
      "Media bytes do not match the declared MIME type or exceed 50 MB",
    );
  }
  const identity = JSON.stringify([assetId, versionId]);
  const normalized = fileName.toLowerCase();
  if (seen.has(identity) || filenames.has(normalized)) {
    throw new Error(
      "Duplicate asset/version identity or case-insensitive media filename",
    );
  }
  seen.add(identity);
  filenames.add(normalized);
}

function mediaIssues(references, identities, mediaCount) {
  const issues = [];
  for (const { assetId, versionId, location } of references) {
    if (!identities.has(JSON.stringify([assetId, versionId]))) {
      issues.push({ code: "missing-packaged-media-version", location });
    }
  }
  if (mediaCount || references.length) {
    issues.push({
      code: "bundled-media-requires-package-import",
      location: "media",
    });
  }
  return issues;
}

function binaryMetadata(bytes) {
  return {
    byteLength: bytes.length,
    sha256: sha256(bytes),
    base64: bytes.toString("base64"),
  };
}

function unpackBinary(value, label) {
  if (
    !object(value) ||
    !Number.isSafeInteger(value.byteLength) ||
    value.byteLength <= 0 ||
    value.byteLength > maxPayloadBytes ||
    typeof value.base64 !== "string" ||
    value.base64.length !== Math.ceil(value.byteLength / 3) * 4 ||
    !strictBase64.test(value.base64)
  ) {
    throw new Error(`Invalid byte payload for ${label}`);
  }
  const bytes = Buffer.from(value.base64, "base64");
  if (
    bytes.length !== value.byteLength ||
    bytes.toString("base64") !== value.base64 ||
    sha256(bytes) !== value.sha256
  ) {
    throw new Error(`Byte length, encoding, or checksum mismatch for ${label}`);
  }
  return bytes;
}

export function packQuestionBank(paperBytes, media = []) {
  const { paperId, questionCount } = inspectPaper(paperBytes);
  const seen = new Set();
  const filenames = new Set();
  let totalBytes = paperBytes.length;
  const assets = media.map((item) => {
    inspectMedia(item, seen, filenames);
    const { assetId, versionId, fileName, mimeType, bytes } = item;
    totalBytes += bytes.length;
    if (totalBytes > maxPackageBytes * 0.75)
      throw new Error("Combined paper and media exceed the package size limit");
    if (item.sha256 !== undefined && item.sha256 !== sha256(bytes)) {
      throw new Error("Media bytes do not match the manifest checksum");
    }
    return { assetId, versionId, fileName, mimeType, ...binaryMetadata(bytes) };
  });
  return {
    format,
    formatVersion,
    paper: { paperId, questionCount, ...binaryMetadata(paperBytes) },
    assets,
  };
}

export function verifyQuestionBank(bundle) {
  if (
    !object(bundle) ||
    bundle.format !== format ||
    bundle.formatVersion !== formatVersion ||
    !object(bundle.paper) ||
    !Array.isArray(bundle.assets)
  ) {
    throw new Error("Unsupported question-bank package format or version");
  }
  const paperBytes = unpackBinary(bundle.paper, "paper");
  const { paperId, questionCount, issues, mediaReferences } =
    inspectPaper(paperBytes);
  if (
    bundle.paper.paperId !== paperId ||
    bundle.paper.questionCount !== questionCount
  ) {
    throw new Error(
      "Paper identity or question inventory does not match the payload",
    );
  }
  const seen = new Set();
  const filenames = new Set();
  const assets = bundle.assets.map((entry, index) => {
    const value = {
      ...entry,
      bytes: unpackBinary(entry, `asset ${index + 1}`),
    };
    inspectMedia(value, seen, filenames);
    return value;
  });
  return {
    paperBytes,
    assets,
    summary: {
      paperId,
      questionCount,
      assetCount: assets.length,
      issues: [...issues, ...mediaIssues(mediaReferences, seen, assets.length)],
    },
  };
}

export async function importQuestionBankBundle(bundle, env, fetcher = fetch) {
  const origin = new URL(env.QUESTION_BANK_IMPORT_URL);
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(
    origin.hostname,
  );
  if (
    origin.username ||
    origin.password ||
    !["http:", "https:"].includes(origin.protocol) ||
    (!loopback &&
      (origin.protocol !== "https:" ||
        env.QUESTION_BANK_IMPORT_TARGET !== "staging"))
  ) {
    throw new Error(
      "Use a loopback backend or explicitly configured HTTPS staging endpoint",
    );
  }
  const accessToken = env.QUESTION_BANK_IMPORT_TOKEN;
  const csrfToken = env.QUESTION_BANK_IMPORT_CSRF_TOKEN;
  if (!accessToken || !csrfToken)
    throw new Error("Authenticated admin access and CSRF tokens are required");

  const checked = verifyQuestionBank(bundle);
  const paper = parseJson(checked.paperBytes, "Paper");
  const assets = new Map(
    checked.assets.map((asset) => [
      JSON.stringify([asset.assetId, asset.versionId]),
      asset,
    ]),
  );
  const { mediaReferences } = inspectPaper(checked.paperBytes);
  const used = new Map();
  const bindings = [];
  const primaryPaths = new Set();
  for (const ref of mediaReferences) {
    const key = JSON.stringify([ref.assetId, ref.versionId]);
    const asset = assets.get(key);
    if (!asset)
      throw new Error(`Missing referenced media version at ${ref.location}`);
    const path = /^sections\[(\d+)\]\.questions\[(\d+)\]\.(.+)$/.exec(
      ref.location,
    );
    if (!path)
      throw new Error(
        `Paper- and section-level media attachment is unavailable at ${ref.location}`,
      );
    const question = paper.sections[Number(path[1])].questions[Number(path[2])];
    const slot = path[3];
    const primary =
      ["image", "imageAsset", "questionImage"].includes(slot) ||
      (["media", "media.0"].includes(slot) &&
        asset.mimeType.startsWith("image/"));
    if (
      primary &&
      (!asset.mimeType.startsWith("image/") || primaryPaths.has(question))
    ) {
      throw new Error(
        `Expected one valid primary question image at ${ref.location}`,
      );
    }
    if (primary) primaryPaths.add(question);
    used.set(key, asset);
    bindings.push({ question, slot, key, primary });
  }

  async function post(route, body) {
    const response = await fetcher(new URL(route, origin), {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "x-csrf-token": csrfToken,
        "x-client-app": "admin-web",
        origin: env.QUESTION_BANK_IMPORT_ORIGIN || origin.origin,
        ...(env.QUESTION_BANK_IMPORT_ADMIN_API_KEY
          ? { "x-admin-api-key": env.QUESTION_BANK_IMPORT_ADMIN_API_KEY }
          : {}),
      },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok)
      throw new Error(`${route} failed with HTTP ${response.status}`);
    const result = await response.json();
    if (!result.success) throw new Error(`${route} did not complete`);
    return result.data;
  }

  const paperForm = (bytes) => {
    const body = new FormData();
    body.set(
      "file",
      new Blob([bytes], { type: "application/json" }),
      "portable-paper.json",
    );
    body.set("strict", "true");
    return body;
  };
  const preview = await post(
    "/api/import/full-test/preview",
    paperForm(checked.paperBytes),
  );
  if (preview?.errors?.length)
    throw new Error("Paper validation failed before asset upload");

  const resolved = new Map();
  for (const [key, asset] of used) {
    const form = new FormData();
    form.set(
      "file",
      new Blob([asset.bytes], { type: asset.mimeType }),
      asset.fileName,
    );
    for (const name of ["assetId", "versionId", "sha256"])
      form.set(name, asset[name]);
    form.set("category", "test-image");
    const { id, assetId, versionId, sha256 } = await post(
      "/api/admin/assets/upload",
      form,
    );
    if (
      !Number.isSafeInteger(Number(id)) ||
      Number(id) <= 0 ||
      assetId !== asset.assetId ||
      versionId !== asset.versionId ||
      sha256 !== asset.sha256
    ) {
      throw new Error(
        "Uploaded asset did not match its immutable package identity",
      );
    }
    resolved.set(key, { id: Number(id), assetId, versionId, sha256 });
  }
  const byQuestion = new Map();
  for (const { question, slot, key, primary } of bindings) {
    const asset = resolved.get(key);
    if (primary) question.imageAssetId = asset.id;
    if (!byQuestion.has(question)) byQuestion.set(question, []);
    byQuestion.get(question).push({ path: slot, ...asset });
  }
  for (const [question, media] of byQuestion) {
    question.source = {
      ...(object(question.source) ? question.source : {}),
      portableMedia: media.sort(
        (a, b) => a.path.localeCompare(b.path) || a.id - b.id,
      ),
    };
  }
  const result = await post(
    "/api/import/full-test/import",
    paperForm(Buffer.from(JSON.stringify(paper))),
  );
  if (!result?.testId)
    throw new Error("Import did not return a test identifier");
  return {
    testId: result.testId,
    questionsCreated: result.questionsCreated,
    mediaVersionsResolved: resolved.size,
  };
}

async function readLimited(file, limit) {
  const stats = await stat(file);
  if (!stats.isFile() || stats.size > limit)
    throw new Error("Input must be a regular file within the size limit");
  const bytes = await readFile(file);
  if (bytes.length > limit)
    throw new Error("Input changed and now exceeds the size limit");
  return bytes;
}

async function loadMedia(manifest) {
  if (!manifest) return [];
  const root = await realpath(path.dirname(manifest));
  const rows = parseJson(
    await readLimited(manifest, 1024 * 1024),
    "Media manifest",
  );
  if (!Array.isArray(rows)) throw new Error("Media manifest must be an array");
  const result = [];
  let mediaBytes = 0;
  for (const row of rows) {
    if (
      !object(row) ||
      typeof row.sourcePath !== "string" ||
      !row.sourcePath ||
      path.isAbsolute(row.sourcePath)
    ) {
      throw new Error("Each media entry needs a relative sourcePath");
    }
    const source = await realpath(path.resolve(root, row.sourcePath));
    const relative = path.relative(root, source);
    if (
      !relative ||
      relative === ".." ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new Error(
        "Media source paths must resolve within the manifest directory",
      );
    }
    const bytes = await readLimited(source, maxPayloadBytes);
    mediaBytes += bytes.length;
    if (mediaBytes > maxPackageBytes * 0.75)
      throw new Error("Combined media exceeds the package size limit");
    result.push({ ...row, bytes });
  }
  return result;
}

async function main() {
  const [operation, source, output, mediaManifest, ...extra] =
    process.argv.slice(2);
  if (
    (operation === "pack" && (!source || !output || extra.length)) ||
    (operation === "check" && (!source || output)) ||
    (operation === "import" && (!source || output)) ||
    (operation === "unpack" && (!source || !output || mediaManifest)) ||
    !["pack", "check", "unpack", "import"].includes(operation)
  ) {
    throw new Error(
      "Usage: portable-question-bank.mjs pack <paper.json> <package.json> [media.json] | check <package.json> | unpack <package.json> <new-directory> | import <package.json>",
    );
  }
  if (operation === "pack") {
    const paperBytes = await readLimited(source, maxPayloadBytes);
    const bundle = packQuestionBank(paperBytes, await loadMedia(mediaManifest));
    const { summary } = verifyQuestionBank(bundle);
    const bytes = Buffer.from(JSON.stringify(bundle));
    if (bytes.length > maxPackageBytes)
      throw new Error("Package exceeds 128 MB");
    await writeFile(output, bytes, { flag: "wx", mode: 0o600 });
    console.log(JSON.stringify(summary, null, 2));
    return;
  }
  const bundle = parseJson(
    await readLimited(source, maxPackageBytes),
    "Package",
  );
  if (operation === "import") {
    console.log(
      JSON.stringify(
        await importQuestionBankBundle(bundle, process.env),
        null,
        2,
      ),
    );
    return;
  }
  const checked = verifyQuestionBank(bundle);
  if (operation === "unpack") {
    await mkdir(output, { mode: 0o700 });
    await writeFile(path.join(output, "paper.json"), checked.paperBytes, {
      flag: "wx",
      mode: 0o600,
    });
    if (checked.assets.length)
      await mkdir(path.join(output, "assets"), { mode: 0o700 });
    for (const asset of checked.assets) {
      await writeFile(
        path.join(output, "assets", asset.fileName),
        asset.bytes,
        { flag: "wx", mode: 0o600 },
      );
    }
    const mediaManifest = checked.assets.map(
      ({ assetId, versionId, fileName, mimeType, sha256: digest }) => ({
        assetId,
        versionId,
        fileName,
        mimeType,
        sha256: digest,
        sourcePath: `assets/${fileName}`,
      }),
    );
    await writeFile(
      path.join(output, "media.json"),
      JSON.stringify(mediaManifest, null, 2) + "\n",
      {
        flag: "wx",
        mode: 0o600,
      },
    );
  }
  console.log(JSON.stringify(checked.summary, null, 2));
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main().catch((error) => {
    console.error(
      error.code ? `Package command failed (${error.code})` : error.message,
    );
    process.exitCode = 1;
  });
}
