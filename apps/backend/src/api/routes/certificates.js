import express from "express";
import { asyncHandler } from "../../middleware/asyncHandler.js";
import { protect, admin } from "../../middleware/auth.middleware.js";
import { createRateLimiter } from "../../middleware/rateLimiterFactory.js";
import { pool } from "../../infrastructure/database/postgres-helpers.js";
import certificateService from "../../services/certificateService.js";

const router = express.Router();
const verifyLimiter = createRateLimiter("generous");
const HASH_RE = /^[a-f0-9]{64}$/i;

/**
 * List authenticated user's issued (non-revoked) certificates.
 */
router.get(
  "/my",
  protect,
  asyncHandler(async (req, res) => {
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 20, 1),
      100,
    );
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    try {
      const { rows } = await pool.query(
        `SELECT id, attempt_id, test_id, hash, recipient_name, test_title,
                score, total_marks, percentage, issued_at
           FROM public.certificates
          WHERE user_id = $1 AND is_revoked = FALSE
          ORDER BY issued_at DESC, id DESC
          LIMIT $2 OFFSET $3`,
        [req.user.id, limit, offset],
      );
      const data = rows.map((cert) => ({
        id: cert.id,
        attemptId: cert.attempt_id,
        testId: cert.test_id,
        certificateId: `CERT-${cert.attempt_id}-${String(cert.hash || "").substring(0, 6)}`,
        verificationHash: cert.hash,
        recipientName: cert.recipient_name,
        testTitle: cert.test_title,
        score: Number(cert.score || 0),
        totalMarks: Number(cert.total_marks || 0),
        percentage: Number(cert.percentage || 0),
        issuedAt: cert.issued_at,
        issuer: "Trstprep Learning Engine",
        verificationUrl: `/api/certificates/verify/${cert.hash}`,
      }));
      return res.json({ success: true, count: data.length, data });
    } catch (err) {
      if (err?.code === "42P01") {
        return res.json({ success: true, count: 0, data: [] });
      }
      throw err;
    }
  }),
);

/**
 * Issue (or return existing) certificate for an eligible completed attempt owned by the user.
 */
router.post(
  "/attempts/:attemptId",
  protect,
  asyncHandler(async (req, res) => {
    const attemptId = Number(req.params.attemptId);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid attemptId" });
    }
    const result = await certificateService.generateCertificate(
      attemptId,
      req.user.id,
    );
    if (!result.success) {
      return res
        .status(result.statusCode || 400)
        .json({ success: false, message: result.message });
    }
    return res.status(201).json(result);
  }),
);

/**
 * Public cryptographic hash verification endpoint (rate-limited).
 */
router.get(
  "/verify/:hash",
  verifyLimiter,
  asyncHandler(async (req, res) => {
    const hash = String(req.params.hash || "").trim();
    if (!HASH_RE.test(hash)) {
      return res
        .status(400)
        .json({
          success: false,
          isValid: false,
          message: "Invalid verification hash",
        });
    }
    const result = await certificateService.verifyCertificate(hash);
    if (!result.isValid) {
      return res.status(404).json({ success: false, ...result });
    }
    return res.json({ success: true, ...result });
  }),
);

/**
 * Admin-only certificate revocation.
 */
router.post(
  "/admin/revoke/:hash",
  protect,
  admin,
  asyncHandler(async (req, res) => {
    const hash = String(req.params.hash || "").trim();
    if (!HASH_RE.test(hash)) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid verification hash" });
    }
    const revoked = await certificateService.revokeCertificate(hash);
    if (!revoked) {
      return res
        .status(404)
        .json({
          success: false,
          message: "Certificate not found or already revoked",
        });
    }
    return res.json({ success: true, revoked: true });
  }),
);

export default router;
