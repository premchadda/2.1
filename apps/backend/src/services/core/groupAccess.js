import { dbHelpers } from "../../infrastructure/database/postgres-helpers.js";
import { idsMatch } from "./common.js";

const isAdminUser = (user) => Boolean(user?.isAdmin || user?.role === "admin");

function deny(user, message) {
  if (!user?.id) {
    return { ok: false, status: 401, message: "Authentication required" };
  }
  return { ok: false, status: 403, message };
}

/**
 * Shared membership decision for group-scoped content.
 *
 * - Private group: only members (or admins) may read or write.
 * - Public group: anyone may read; writes that require membership still need
 *   the caller to be a member.
 * - Anonymous callers hitting private content get 401, authenticated
 *   non-members get 403, so group existence is not leaked.
 */
export function evaluateGroupAccess(
  group,
  user,
  {
    isMember = false,
    isPrivate = false,
    requireMembership = false,
    privateMessage = "This group is private",
    membershipMessage = "Group membership required",
  } = {},
) {
  const admin = isAdminUser(user);
  if (isPrivate && !isMember && !admin) {
    return deny(user, privateMessage);
  }
  if (requireMembership && !isMember && !admin) {
    return deny(user, membershipMessage);
  }
  return { ok: true, group, isMember };
}

/**
 * Resolve access to a study group. Membership lives in studyGroupMembers.
 */
export async function requireStudyGroupAccess(
  groupId,
  user,
  { requireMembership = false } = {},
) {
  const group = await dbHelpers.findById("studyGroups", groupId);
  if (!group || group.isActive === false) {
    return { ok: false, status: 404, message: "Study group not found" };
  }
  const member = user?.id
    ? await dbHelpers.findOne("studyGroupMembers", {
        groupId: group._id || group.id,
        userId: user.id,
        isActive: { $ne: false },
      })
    : null;
  return evaluateGroupAccess(group, user, {
    isMember: Boolean(member),
    isPrivate: Boolean(group.isPrivate),
    requireMembership,
    privateMessage: "This study group is private",
    membershipMessage: "Join this study group to perform this action",
  });
}

/**
 * Resolve access to a community group. Membership is stored on the group row
 * (members/admins arrays) plus creator ownership.
 */
export async function requireCommunityGroupAccess(
  groupId,
  user,
  { requireMembership = false } = {},
) {
  if (!groupId) return { ok: true, group: null, isMember: true };
  const group = await dbHelpers.findById("communityGroups", groupId);
  if (!group || (group.isActive === false && !user?.isAdmin)) {
    return { ok: false, status: 404, message: "Group not found" };
  }
  const members = Array.isArray(group.members) ? group.members : [];
  const isMember = Boolean(
    user &&
    (isAdminUser(user) ||
      idsMatch(group.createdBy, user.id) ||
      idsMatch(group.userId, user.id) ||
      members.some((id) => String(id) === String(user.id))),
  );
  return evaluateGroupAccess(group, user, {
    isMember,
    isPrivate: group.isPublic === false,
    requireMembership,
    privateMessage: "This group is private. Membership is required.",
    membershipMessage: "Group membership required",
  });
}
