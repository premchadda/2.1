import { Router } from "express";
import rateLimit from "express-rate-limit";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { getClientIp } from "../../shared/utils/clientIp.js";

const router = Router();
const contactLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  message: {
    success: false,
    message:
      "Too many inquiries submitted. Please wait a minute and try again.",
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `contact-${getClientIp(req)}`,
});
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const toText = (value, maxLength) =>
  typeof value === "string" ? value.trim().slice(0, maxLength) : "";

/**
 * @route   POST /api/contact
 * @desc    Submit student contact inquiry
 * @access  Public
 */
router.post("/", contactLimiter, async (req, res) => {
  const { name, email, phone, subject, message } = req.body || {};
  const inquiry = {
    name: toText(name, 200),
    email: toText(email, 254),
    phone: toText(phone, 30),
    subject: toText(subject, 200),
    message: toText(message, 5000),
  };
  if (!inquiry.name || !inquiry.email || !inquiry.message) {
    return res.status(400).json({
      success: false,
      message: "Name, email, and message are required",
    });
  }
  if (!EMAIL_RE.test(inquiry.email)) {
    return res.status(400).json({
      success: false,
      message: "Please provide a valid email address",
    });
  }

  try {
    const saved = await dbHelpers.insertOne("activityLogs", {
      userId: req.user?.id || null,
      activityType: "contact_inquiry",
      details: JSON.stringify(inquiry),
      ipAddress: getClientIp(req),
      createdAt: new Date().toISOString(),
    });
    if (!saved) throw new Error("Inquiry was not persisted");
    return res.json({
      success: true,
      message: "Thank you. Your inquiry was received.",
    });
  } catch {
    // The inbox record is the submission, not optional telemetry. Do not
    // acknowledge a message we did not save or expose its contents in logs.
    return res.status(503).json({
      success: false,
      message: "We could not save your message. Please try again.",
    });
  }
});

export default router;
