import { Router } from "express";
import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { getClientIp } from "../../shared/utils/clientIp.js";

const router = Router();

const toText = (value) => (typeof value === "string" ? value.trim() : "");

/**
 * @route   POST /api/contact
 * @desc    Submit student contact inquiry
 * @access  Public
 */
router.post("/", async (req, res) => {
  const { name, email, phone, subject, message } = req.body || {};
  const inquiry = {
    name: toText(name),
    email: toText(email),
    phone: toText(phone),
    subject: toText(subject),
    message: toText(message),
  };
  if (!inquiry.name || !inquiry.email || !inquiry.message) {
    return res.status(400).json({
      success: false,
      message: "Name, email, and message are required",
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
