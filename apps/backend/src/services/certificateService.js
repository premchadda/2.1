import crypto from "crypto";
import {
  pool,
  withTransaction,
} from "../infrastructure/database/postgres-helpers.js";
import logger from "../infrastructure/logger/logger.js";

/**
 * Certificate Generation Engine
 * Generates verified exam/test completion certificates with cryptographic SHA-256 verification hash.
 *
 * SECURITY FIX (Phase 3.9): verifyCertificate now does a DB lookup instead of
 * accepting any arbitrary string. A per-certificate random salt makes the hash
 * unguessable even if the attacker knows the attempt_id/user_id/test_id.
 */
class CertificateService {
  /**
   * Ensure the certificates table exists. Called lazily on first use.
   */
  async ensureTable() {
    // Schema is owned by migrations, never by a public request.
  }

  /**
   * Generate certificate payload for a completed test attempt.
   */
  async generateCertificate(attemptId, userId) {
    return withTransaction(async (client) => {
      const { rows } = await client.query(
        `
        SELECT a.id AS attempt_id, a.user_id, a.test_id, a.score, a.total_marks,
          a.submitted_at, a.is_completed, a.status, t.title AS test_title,
          COALESCE(to_jsonb(t)->>'passing_marks', to_jsonb(t)->>'passingMarks') AS passing_marks,
          u.name AS user_name
        FROM attempts a JOIN tests t ON t.id=a.test_id JOIN users u ON u.id=a.user_id
        WHERE a.id=$1 AND a.user_id=$2 FOR UPDATE OF a`,
        [attemptId, userId],
      );
      const a = rows[0];
      if (!a)
        return {
          success: false,
          statusCode: 404,
          message: "Attempt not found or access denied",
        };
      const hasNumericValue = (v) => v != null && String(v).trim() !== "";
      const score = hasNumericValue(a.score) ? Number(a.score) : NaN,
        total = hasNumericValue(a.total_marks) ? Number(a.total_marks) : NaN,
        pass = hasNumericValue(a.passing_marks) ? Number(a.passing_marks) : NaN;
      if (
        a.is_completed !== true ||
        a.status !== "completed" ||
        !a.submitted_at ||
        !Number.isFinite(score) ||
        !Number.isFinite(total) ||
        total <= 0 ||
        !Number.isFinite(pass) ||
        pass < 0 ||
        score < pass
      ) {
        return {
          success: false,
          statusCode: 409,
          message:
            "A submitted, completed attempt meeting the configured passing mark is required",
        };
      }
      const existing = await client.query(
        "SELECT * FROM certificates WHERE attempt_id=$1 ORDER BY is_revoked DESC, id ASC",
        [attemptId],
      );
      if (existing.rows.some((row) => row.is_revoked))
        return {
          success: false,
          statusCode: 409,
          message: "Certificate for this attempt has been revoked",
        };
      let cert = existing.rows[0];
      if (!cert) {
        const salt = crypto.randomBytes(16).toString("hex");
        const hash = crypto
          .createHash("sha256")
          .update(`${attemptId}:${userId}:${salt}`)
          .digest("hex");
        const inserted = await client.query(
          `INSERT INTO certificates
          (attempt_id,user_id,test_id,hash,salt,recipient_name,test_title,score,total_marks,percentage)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
          [
            attemptId,
            userId,
            a.test_id,
            hash,
            salt,
            a.user_name,
            a.test_title,
            score,
            total,
            Number(((score / total) * 100).toFixed(1)),
          ],
        );
        cert = inserted.rows[0];
        if (!cert) throw new Error("Certificate could not be persisted");
      }
      return {
        success: true,
        data: {
          certificateId: `CERT-${cert.attempt_id}-${cert.hash.substring(0, 6)}`,
          verificationHash: cert.hash,
          recipientName: cert.recipient_name,
          testTitle: cert.test_title,
          score: Number(cert.score),
          totalMarks: Number(cert.total_marks),
          percentage: Number(cert.percentage),
          issuedAt: cert.issued_at,
          issuer: "Trstprep Learning Engine",
          verificationUrl: `/api/certificates/verify/${cert.hash}`,
        },
      };
    });
  }

  /**
   * Verify certificate by hash — does a DB lookup instead of accepting any string.
   */
  async verifyCertificate(hash) {
    if (!hash || typeof hash !== "string") {
      return { isValid: false, message: "Invalid verification hash" };
    }

    try {
      await this.ensureTable();
      const { rows } = await pool.query(
        `SELECT c.*, u.name as user_name, t.title as test_title
         FROM certificates c
         LEFT JOIN users u ON c.user_id = u.id
         LEFT JOIN tests t ON c.test_id = t.id
         WHERE c.hash = $1 AND c.is_revoked = FALSE`,
        [hash],
      );

      if (rows.length === 0) {
        return {
          isValid: false,
          message: "Certificate not found or has been revoked",
        };
      }

      const cert = rows[0];
      return {
        isValid: true,
        verificationHash: hash,
        status: "AUTHENTIC_TRSTPREP_CERTIFICATE",
        certificateId: `CERT-${cert.attempt_id}-${hash.substring(0, 6)}`,
        recipientName: cert.recipient_name || cert.user_name || "Student",
        testTitle:
          cert.test_title || cert.test_title || "Competitive Exam Mock",
        score: Number(cert.score || 0),
        totalMarks: Number(cert.total_marks || 100),
        percentage: Number(cert.percentage || 0),
        issuedAt: cert.issued_at,
      };
    } catch (err) {
      logger.error("[Certificate] Verification failed:", err.message);
      return {
        isValid: false,
        message: "Certificate verification system unavailable",
      };
    }
  }

  /**
   * Revoke a certificate (admin only).
   */
  async revokeCertificate(hash) {
    if (!hash || typeof hash !== "string") {
      return false;
    }
    try {
      await this.ensureTable();
      const { rows } = await pool.query(
        `UPDATE certificates SET is_revoked = TRUE, revoked_at = NOW() WHERE attempt_id = (SELECT attempt_id FROM certificates WHERE hash = $1) AND is_revoked = FALSE RETURNING id`,
        [hash],
      );
      return rows.length > 0;
    } catch (err) {
      logger.error("[Certificate] Revoke failed:", err.message);
      return false;
    }
  }
}

export default new CertificateService();
