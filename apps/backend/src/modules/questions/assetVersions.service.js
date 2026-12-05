import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";

const identityPattern = /^[0-9A-Za-z][0-9A-Za-z_.-]{0,99}$/;
const checksumPattern = /^[0-9a-f]{64}$/;

const versionError = (status, message) =>
  Object.assign(new Error(message), { status });

export function validateAssetVersionIdentity(assetId, versionId) {
  if (
    typeof assetId !== "string" ||
    typeof versionId !== "string" ||
    !identityPattern.test(assetId) ||
    !identityPattern.test(versionId)
  ) {
    throw versionError(
      400,
      "Asset and version IDs must be stable tokens of up to 100 characters",
    );
  }
}

export async function prepareAssetVersion(file, payload = {}, previous = null) {
  const explicit = ["assetId", "versionId", "sha256"].some((key) =>
    Object.hasOwn(payload, key),
  );
  if (explicit) {
    validateAssetVersionIdentity(payload.assetId, payload.versionId);
    if (
      typeof payload.sha256 !== "string" ||
      !checksumPattern.test(payload.sha256)
    ) {
      throw versionError(
        400,
        "An explicit version requires a lowercase SHA-256 digest",
      );
    }
  }
  const previousAssetId = previous?.id ?? previous?._id ?? null;
  const previousLogicalId =
    previousAssetId == null
      ? null
      : (previous.metadata?.assetId ??
        previous.publicIdUuid ??
        previous.public_id_uuid ??
        `asset-${previousAssetId}`);
  if (explicit && previousLogicalId && payload.assetId !== previousLogicalId) {
    throw versionError(
      400,
      "A replacement version must keep the previous logical asset ID",
    );
  }

  const hash = createHash("sha256");
  let byteLength = 0;
  if (file.buffer) {
    hash.update(file.buffer);
    byteLength = file.buffer.length;
  } else {
    for await (const chunk of createReadStream(file.path)) {
      hash.update(chunk);
      byteLength += chunk.length;
    }
  }
  const sha256 = hash.digest("hex");
  if (explicit && sha256 !== payload.sha256) {
    throw versionError(
      400,
      "Uploaded bytes do not match the supplied SHA-256 digest",
    );
  }

  return {
    explicit,
    metadata: {
      assetId: explicit ? payload.assetId : (previousLogicalId ?? randomUUID()),
      versionId: explicit ? payload.versionId : randomUUID(),
      sha256,
      byteLength,
      previousAssetId,
    },
  };
}

export async function lockAssetVersion(client, assetId, versionId) {
  validateAssetVersionIdentity(assetId, versionId);
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
    JSON.stringify(["asset-version", assetId, versionId]),
  ]);
}

export async function readAssetVersion(
  db,
  assetId,
  versionId,
  { includeInactive = false } = {},
) {
  validateAssetVersionIdentity(assetId, versionId);
  const { rows } = await db.query(
    `SELECT * FROM assets
     WHERE metadata ? 'versionId' AND metadata->>'assetId' = $1 AND metadata->>'versionId' = $2
       AND ($3::boolean OR is_active = true)
     ORDER BY id LIMIT 2`,
    [assetId, versionId, includeInactive],
  );
  if (rows.length > 1)
    throw versionError(
      409,
      "This immutable asset version has duplicate storage records",
    );
  return rows[0] ?? null;
}

export async function findReusableAssetVersion(client, version, mimeType) {
  await lockAssetVersion(client, version.assetId, version.versionId);
  const record = await readAssetVersion(
    client,
    version.assetId,
    version.versionId,
    {
      includeInactive: true,
    },
  );
  if (!record) return null;
  if (
    record.metadata?.sha256 !== version.sha256 ||
    record.metadata?.byteLength !== version.byteLength ||
    (record.type ?? record.mime_type) !== mimeType
  ) {
    throw versionError(
      409,
      "This asset version already identifies different content",
    );
  }
  if (record.is_active !== true || record.is_deleted === true) {
    throw versionError(
      409,
      "Restore the existing asset version before reusing it",
    );
  }
  return record;
}
