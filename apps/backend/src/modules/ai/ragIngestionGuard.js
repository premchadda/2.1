import { getRequestIdentity } from "../../../config/database-replicas.js";

/**
 * RAG documents are a shared course corpus, not user-scoped uploads.
 * The current integration is internal and has no HTTP caller or worker.
 * A future caller must establish an authenticated admin identity via the
 * existing middleware/ALS before accepting a document. Never infer service
 * privileges from a missing request identity or accept a role in the payload.
 */
export function assertRagIngestionAuthorized() {
  if (!["true", "1", "yes"].includes(process.env.ENABLE_PDF_INGESTION)) {
    throw Object.assign(new Error("Document ingestion is disabled"), {
      statusCode: 403,
      code: "RAG_INGESTION_DISABLED",
    });
  }
  const identity = getRequestIdentity();
  if (identity?.isAdmin !== "true" || !identity?.userId) {
    throw Object.assign(
      new Error("Document ingestion requires an authenticated administrator"),
      {
        statusCode: 403,
        code: "RAG_INGESTION_FORBIDDEN",
      },
    );
  }
}
