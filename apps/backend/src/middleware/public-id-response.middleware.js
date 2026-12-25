import { dbHelpers } from "../infrastructure/database/postgres-helpers.js";

const isPlainObject = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const STRIPPED_KEYS = new Set([
  "artifactHash",
  "artifact_hash",
  "preparedArtifact",
  "sourcePlacementOrdinal",
  "source_placement_ordinal",
  "content_ordinal",
  "contentOrdinal",
  "artifactSnapshot",
  "publicIdUuid",
  "public_id_uuid",
  "_publicId",
  "_legacyId",
]);

const shouldStripKey = (key, childValue) =>
  STRIPPED_KEYS.has(key) ||
  (key === "publicId" && typeof childValue === "string");

const transformPayload = (value, shouldUsePublicId) => {
  if (Array.isArray(value)) {
    let transformed = null;
    for (let i = 0; i < value.length; i++) {
      const item = value[i];
      const nextItem = transformPayload(item, shouldUsePublicId);
      if (nextItem !== item && !transformed) {
        transformed = value.slice(0, i);
      }
      if (transformed) {
        transformed.push(nextItem);
      }
    }
    return transformed || value;
  }

  if (!isPlainObject(value)) {
    return value;
  }

  const keys = Object.keys(value);
  let transformed = null;

  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const childValue = value[key];

    if (shouldStripKey(key, childValue)) {
      if (!transformed) {
        transformed = {};
        for (let j = 0; j < i; j++) {
          const prevKey = keys[j];
          transformed[prevKey] = value[prevKey];
        }
      }
      continue;
    }

    // CRITICAL: We preserve _id for relationship mapping in the admin panel
    // Keep internal mapping for now to avoid breaking existing UI components
    /*
    if (shouldUsePublicId && key === '_id') {
      continue
    }
    */

    const nextValue = transformPayload(childValue, shouldUsePublicId);
    if (nextValue !== childValue && !transformed) {
      transformed = {};
      for (let j = 0; j < i; j++) {
        const prevKey = keys[j];
        transformed[prevKey] = value[prevKey];
      }
    }
    if (transformed) {
      transformed[key] = nextValue;
    }
  }

  if (
    shouldUsePublicId &&
    typeof value.publicId === "string" &&
    value.publicId.trim()
  ) {
    if (!transformed) {
      transformed = { ...value };
    }
    transformed.id = value.publicId;
  }

  return transformed || value;
};

export function publicIdResponseMiddleware(req, res, next) {
  const originalJson = res.json.bind(res);

  res.json = (body) => {
    const shouldUsePublicId = dbHelpers?.shouldUsePublicId?.() !== false;
    return originalJson(transformPayload(body, shouldUsePublicId));
  };

  next();
}
