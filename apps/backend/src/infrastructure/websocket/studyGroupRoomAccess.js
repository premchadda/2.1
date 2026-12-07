import { requireStudyGroupAccess } from "../../services/core/groupAccess.js";

/**
 * Authorize a Socket.IO client joining a study-group chat room.
 *
 * Chat rooms are only joined by authenticated members of an active group;
 * callers must check `ok` before calling socket.join().
 */
export async function authorizeStudyGroupRoom({ groupId, userId } = {}) {
  if (!groupId) {
    return { ok: false, message: "Valid groupId is required" };
  }
  if (!userId) {
    return { ok: false, message: "Authentication required" };
  }
  try {
    const access = await requireStudyGroupAccess(
      groupId,
      { id: userId },
      { requireMembership: true },
    );
    if (!access.ok) {
      let message = access.message;
      if (access.status === 404) message = "Study group not found";
      else if (access.status === 403)
        message = "Not a member of this study group";
      return { ok: false, message };
    }
    return { ok: true, group: access.group };
  } catch {
    // Fail closed: an unverifiable membership must never grant the room.
    return { ok: false, message: "Could not verify study group membership" };
  }
}
