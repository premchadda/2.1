import { createHash } from "node:crypto";

// Do not expose raw device session identifiers as room names. Include the
// owner so a legacy primary-ID alias cannot collide with another user's room.
export function sessionRoomKey(userId, sessionId) {
  if (userId == null || !sessionId) return null;
  const digest = createHash("sha256")
    .update(JSON.stringify([String(userId), String(sessionId)]))
    .digest("hex");
  return `device-session:${digest}`;
}
