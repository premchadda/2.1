import express from "express";
import { randomInt } from "node:crypto";
import {
  proQuestionTestSql,
  liveQuestionTestSql,
} from "../../modules/tests/questionPlacements.js";
import {
  getQuestionResponseType,
  isMultipleChoiceKey,
} from "../../shared/utils/scoreAttempt.js";
import { protect, optionalAuth } from "../../middleware/auth.middleware.js";
import { idsMatch } from "../../services/core/common.js";
import {
  dbHelpers,
  pool,
} from "../../infrastructure/database/postgres-helpers.js";
import { sanitizeErrorMessage } from "../../utils/sanitizeError.js";
import {
  findPeerMatches,
  createQuizDuel,
  submitDuelAnswer,
  getDuelStatus,
} from "../../services/core/studyMatchmakerService.js";
import { requireStudyGroupAccess } from "../../services/core/groupAccess.js";
import { sanitizeUserContent } from "../../middleware/htmlSanitizer.js";
import { broadcastToRoom } from "../../infrastructure/websocket/websocketManager.js";
import { requireFeatureAvailable } from "../../middleware/featureAvailability.middleware.js";

const router = express.Router();

// Admin-configured availability gate (SettingsService coming-soon config).
router.use(requireFeatureAvailable("studyGroups"));

// @route   GET /api/study-groups
// @desc    Get all study groups
// @access  Public
router.get("/", optionalAuth, async (req, res) => {
  try {
    const { category, search, limit = 20, offset = 0 } = req.query;
    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 20),
    );
    const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);
    if (
      !Number.isSafeInteger(safeOffset) ||
      [category, search].some(
        (value) => value !== undefined && typeof value !== "string",
      )
    ) {
      return res
        .status(400)
        .json({ success: false, message: "Invalid filters" });
    }

    const userId = Number(req.user?.id);
    const memberId =
      Number.isSafeInteger(userId) && userId > 0 && userId <= 2147483647
        ? userId
        : null;
    const params = [memberId];
    // Only public groups or groups with a current membership. Do not broaden
    // the list for administrators/owners beyond the existing membership rule.
    const conditions = [
      "g.is_active = true",
      "NOT COALESCE(g.is_deleted, false)",
      `(g.is_private IS NOT TRUE OR EXISTS (
        SELECT 1 FROM study_group_members m
        WHERE m.group_id = g.id AND m.user_id = $1
          AND m.is_active IS NOT FALSE AND NOT COALESCE(m.is_deleted, false)
      ))`,
    ];
    if (category && category !== "all") {
      conditions.push(`g.category = $${params.push(category)}`);
    }
    if (search) {
      const term = params.push(search.toLowerCase());
      conditions.push(
        `(strpos(lower(g.name), $${term}) > 0 OR strpos(lower(g.description), $${term}) > 0)`,
      );
    }
    const limitParam = params.push(safeLimit);
    const offsetParam = params.push(safeOffset);

    // The stored member count still determines list order; only count active
    // membership rows for the visible page. Do not send invite codes, member
    // rows, owner identity or private metadata to public list consumers.
    const { rows } = await pool.query(
      `WITH page AS (
         SELECT g.id, g.name, g.description, g.category, g.is_private,
                g.max_members, g.member_count AS stored_member_count
           FROM study_groups g WHERE ${conditions.join(" AND ")}
          ORDER BY COALESCE(g.member_count, 0) DESC, g.id ASC
          LIMIT $${limitParam} OFFSET $${offsetParam}
       )
       SELECT page.id, page.name, page.description, page.category, page.is_private,
              page.max_members, members.member_count
         FROM page
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS member_count FROM study_group_members m
           WHERE m.group_id = page.id AND m.is_active IS NOT FALSE
             AND NOT COALESCE(m.is_deleted, false)
         ) members ON true
         ORDER BY COALESCE(page.stored_member_count, 0) DESC, page.id ASC`,
      params,
    );
    const groupsWithCounts = rows.map(({ member_count, ...row }) => ({
      ...dbHelpers.toCamel(row),
      memberCount: Number(member_count || 0),
      isPrivate: row.is_private === true,
    }));

    res.json({
      success: true,
      data: groupsWithCounts,
      count: groupsWithCounts.length,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/study-groups/:id
// @desc    Get single study group with members
// @access  Public (Private groups require membership)
router.get("/:id", optionalAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (id === "my" || id === "categories") return next();

    const access = await requireStudyGroupAccess(id, req.user);
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }
    const group = access.group;

    // Get members
    const members = await dbHelpers.find("studyGroupMembers", {
      groupId: group._id || group.id,
      isActive: { $ne: false },
    });

    // Get admin info for each member
    const membersWithInfo = await Promise.all(
      members.map(async (member) => {
        const user = await dbHelpers.findById("users", member.userId);
        return {
          ...member,
          userName: user?.name || member.userName,
        };
      }),
    );

    res.json({
      success: true,
      data: {
        ...group,
        members: membersWithInfo,
        memberCount: members.length,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups
// @desc    Create a new study group
// @access  Private
// Group names/descriptions, chat messages, posts and comments are user-authored.
// Sanitize AFTER protect().
router.post("/", protect, sanitizeUserContent(), async (req, res) => {
  try {
    const {
      name,
      description,
      category,
      isPrivate,
      maxMembers = 50,
    } = req.body;

    if (!name || !description) {
      return res
        .status(400)
        .json({ success: false, message: "Name and description required" });
    }

    const group = await dbHelpers.insertOne("studyGroups", {
      name,
      description,
      category: category || "general",
      isPrivate: isPrivate || false,
      maxMembers: maxMembers || 50,
      userId: req.user.id,
      ownerName: req.user.name,
      isActive: true,
      memberCount: 1,
      createdAt: new Date().toISOString(),
    });

    // Add creator as admin member
    await dbHelpers.insertOne("studyGroupMembers", {
      groupId: group._id || group.id,
      userId: req.user.id,
      userName: req.user.name,
      role: "admin",
      joinedAt: new Date().toISOString(),
    });

    res.status(201).json({ success: true, data: group });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   PUT /api/study-groups/:id
// @desc    Update a study group
// @access  Private (owner only)
router.put("/:id", protect, sanitizeUserContent(), async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, category, isPrivate, maxMembers } = req.body;

    const group = await dbHelpers.findById("studyGroups", id);

    if (!group) {
      return res
        .status(404)
        .json({ success: false, message: "Study group not found" });
    }

    if (!idsMatch(group.userId, req.user.id) && req.user.role !== "admin") {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    const updated = await dbHelpers.updateById("studyGroups", id, {
      ...(name && { name }),
      ...(description && { description }),
      ...(category && { category }),
      ...(isPrivate !== undefined && { isPrivate }),
      ...(maxMembers && { maxMembers }),
      updatedAt: new Date().toISOString(),
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   DELETE /api/study-groups/:id
// @desc    Delete a study group
// @access  Private (owner only)
router.delete("/:id", protect, async (req, res) => {
  try {
    const { id } = req.params;

    const group = await dbHelpers.findById("studyGroups", id);

    if (!group) {
      return res
        .status(404)
        .json({ success: false, message: "Study group not found" });
    }

    if (!idsMatch(group.userId, req.user.id) && req.user.role !== "admin") {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    await dbHelpers.softDelete("studyGroups", id, req.user.id);

    res.json({ success: true, message: "Study group deleted" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/:id/join
// @desc    Join a study group
// @access  Private
router.post("/:id/join", protect, async (req, res) => {
  try {
    const { id } = req.params;

    const group = await dbHelpers.findById("studyGroups", id);

    if (!group || group.isActive === false) {
      return res
        .status(404)
        .json({ success: false, message: "Study group not found" });
    }

    if (group.isPrivate && !req.user?.isAdmin && req.user?.role !== "admin") {
      return res.status(403).json({
        success: false,
        message: "Invite required to join a private study group",
      });
    }

    // Check if already a member
    const existingMember = await dbHelpers.findOne("studyGroupMembers", {
      groupId: group._id || group.id,
      userId: req.user.id,
      isActive: { $ne: false },
    });

    if (existingMember) {
      return res
        .status(400)
        .json({ success: false, message: "Already a member" });
    }

    // Check max members
    const members = await dbHelpers.find("studyGroupMembers", {
      groupId: group._id || group.id,
      isActive: { $ne: false },
    });
    if (members.length >= (group.maxMembers || 50)) {
      return res.status(400).json({ success: false, message: "Group is full" });
    }

    // Add member
    const member = await dbHelpers.insertOne("studyGroupMembers", {
      groupId: group._id || group.id,
      userId: req.user.id,
      userName: req.user.name,
      role: "member",
      joinedAt: new Date().toISOString(),
    });

    // Update member count
    await dbHelpers.updateById("studyGroups", id, {
      memberCount: members.length + 1,
    });

    res.status(201).json({ success: true, data: member });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/:id/leave
// @desc    Leave a study group
// @access  Private
router.post("/:id/leave", protect, async (req, res) => {
  try {
    const { id } = req.params;

    const group = await dbHelpers.findById("studyGroups", id);

    if (!group) {
      return res
        .status(404)
        .json({ success: false, message: "Study group not found" });
    }

    // Find and remove member
    const member = await dbHelpers.findOne("studyGroupMembers", {
      groupId: group._id || group.id,
      userId: req.user.id,
      isActive: { $ne: false },
    });

    if (!member) {
      return res.status(400).json({ success: false, message: "Not a member" });
    }

    // Can't leave if only admin
    if (member.role === "admin") {
      const members = await dbHelpers.find("studyGroupMembers", {
        groupId: group._id || group.id,
        isActive: { $ne: false },
      });
      if (members.length === 1) {
        return res.status(400).json({
          success: false,
          message: "Cannot leave as the only admin. Delete the group instead.",
        });
      }
    }

    await dbHelpers.softDelete(
      "studyGroupMembers",
      member._id || member.id,
      req.user.id,
    );

    // Update member count
    const remainingMembers = await dbHelpers.find("studyGroupMembers", {
      groupId: group._id || group.id,
      isActive: { $ne: false },
    });
    await dbHelpers.updateById("studyGroups", id, {
      memberCount: remainingMembers.length,
    });

    res.json({ success: true, message: "Left the group" });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   PUT /api/study-groups/:id/member/:memberId/role
// @desc    Update member role
// @access  Private (group admin only)
router.put("/:id/member/:memberId/role", protect, async (req, res) => {
  try {
    const { id, memberId } = req.params;
    const { role } = req.body;

    const group = await dbHelpers.findById("studyGroups", id);

    if (!group) {
      return res
        .status(404)
        .json({ success: false, message: "Study group not found" });
    }

    // Check if requester is admin
    const requesterMember = await dbHelpers.findOne("studyGroupMembers", {
      groupId: group._id || group.id,
      userId: req.user.id,
      isActive: { $ne: false },
    });

    if (
      (!requesterMember || requesterMember.role !== "admin") &&
      req.user.role !== "admin"
    ) {
      return res
        .status(403)
        .json({ success: false, message: "Not authorized" });
    }

    const memberToUpdate = await dbHelpers.findById(
      "studyGroupMembers",
      memberId,
    );
    if (
      !memberToUpdate ||
      !idsMatch(memberToUpdate.groupId, group._id || group.id)
    ) {
      return res
        .status(404)
        .json({ success: false, message: "Group member not found" });
    }

    const updated = await dbHelpers.updateById("studyGroupMembers", memberId, {
      role,
      updatedAt: new Date().toISOString(),
    });

    res.json({ success: true, data: updated });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/study-groups/my
// @desc    Get user's study groups
// @access  Private
router.get("/my", protect, async (req, res) => {
  try {
    // Single JOIN replaces the previous N+1 (members lookup + 1 query per group),
    // which paid BEGIN + SET LOCAL + SELECT + COMMIT for every group.
    const { rows } = await pool.query(
      `SELECT g.*, m.role AS member_role
         FROM study_group_members m
         JOIN study_groups g ON g.id = m.group_id
        WHERE m.user_id = $1
          AND m.is_active IS NOT FALSE
          AND COALESCE(g.is_deleted, false) = false
          AND COALESCE(g.is_active, true) = true`,
      [req.user.id],
    );

    const groups = rows.map(({ member_role: memberRole, ...groupRow }) => ({
      ...dbHelpers.toCamel(groupRow),
      role: memberRole,
    }));

    res.json({
      success: true,
      data: groups,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/study-groups/categories
// @desc    Get study group categories
// @access  Public
router.get("/categories", async (req, res) => {
  try {
    const categories = [
      { id: "general", name: "General", icon: "👥" },
      { id: "ssc", name: "SSC Preparation", icon: "📋" },
      { id: "railway", name: "Railway Exams", icon: "🚂" },
      { id: "banking", name: "Banking Exams", icon: "🏦" },
      { id: "state-psc", name: "State PSC", icon: "🏛️" },
      { id: "defence", name: "Defence Exams", icon: "🛡️" },
      { id: "teaching", name: "Teaching Exams", icon: "📚" },
    ];

    res.json({ success: true, data: categories });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// ===== GROUP MESSAGES =====
// @route   GET /api/study-groups/:id/messages
// @desc    Get messages in a study group
// @access  Public / Private
router.get("/:id/messages", optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 50, offset = 0 } = req.query;
    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 50),
    );
    const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);

    // Private group chat is members-only (401 anonymous / 403 non-member).
    // Public group chat stays readable so prospective members can see what the
    // circle is about before joining.
    const access = await requireStudyGroupAccess(id, req.user);
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }

    const messages = await dbHelpers.find("studyGroupMessages", {
      groupId: id,
    });
    const sorted = (messages || [])
      .sort(
        (a, b) =>
          new Date(a.createdAt || a.created_at || 0) -
          new Date(b.createdAt || b.created_at || 0),
      )
      .slice(safeOffset, safeOffset + safeLimit);

    const messagesWithUser = await Promise.all(
      sorted.map(async (msg) => {
        const user = await dbHelpers.findById(
          "users",
          msg.userId || msg.user_id,
        );
        return {
          ...msg,
          userName: user?.name || "Student",
        };
      }),
    );

    res.json({
      success: true,
      data: messagesWithUser,
      count: messagesWithUser.length,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/:id/messages
// @desc    Send a message in a study group
// @access  Private
router.post(
  "/:id/messages",
  protect,
  sanitizeUserContent(),
  async (req, res) => {
    try {
      const { id } = req.params;
      const { content, messageType = "text" } = req.body;

      if (!content || !content.trim()) {
        return res
          .status(400)
          .json({ success: false, message: "Message content is required" });
      }

      const access = await requireStudyGroupAccess(id, req.user, {
        requireMembership: true,
      });
      if (!access.ok) {
        return res
          .status(access.status)
          .json({ success: false, message: access.message });
      }

      const newMsg = await dbHelpers.insertOne("studyGroupMessages", {
        groupId: id,
        userId: req.user.id,
        content: content.trim(),
        messageType,
        createdAt: new Date().toISOString(),
      });

      const messagePayload = {
        ...newMsg,
        userName: req.user.name || "You",
        userId: req.user.id,
      };

      try {
        broadcastToRoom(`study-group:${id}`, "group:message:new", {
          message: messagePayload,
          groupId: id,
        });
        broadcastToRoom(`study-group:${id}`, "study-groups:message", {
          message: messagePayload,
          groupId: id,
        });
      } catch {
        // Non-fatal if socket broadcast encounters an issue
      }

      res.status(201).json({
        success: true,
        data: messagePayload,
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// ===== GROUP POSTS =====
// @route   GET /api/study-groups/:id/posts
// @desc    Get discussion posts for a study group
router.get("/:id/posts", optionalAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 50, offset = 0 } = req.query;
    const safeLimit = Math.min(
      100,
      Math.max(1, Number.parseInt(limit, 10) || 50),
    );
    const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);
    const access = await requireStudyGroupAccess(id, req.user);
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }
    const posts = await dbHelpers.find("communityPosts", {
      groupId: id,
      isActive: true,
    });
    const sorted = (posts || [])
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0))
      .slice(safeOffset, safeOffset + safeLimit);

    const postsWithUser = await Promise.all(
      sorted.map(async (post) => {
        const user = await dbHelpers.findById(
          "users",
          post.userId || post.user_id,
        );
        return {
          ...post,
          userName: user?.name || "Student",
          author: user?.name || "Student",
        };
      }),
    );

    res.json({
      success: true,
      data: postsWithUser,
      count: postsWithUser.length,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/:id/posts
// @desc    Create a discussion post in a study group
router.post("/:id/posts", protect, sanitizeUserContent(), async (req, res) => {
  try {
    const { id } = req.params;
    const access = await requireStudyGroupAccess(id, req.user, {
      requireMembership: true,
    });
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }
    // NOTE: a `tags` field used to be accepted on post creation and never
    // persisted. It was removed rather than left implying tagging works.
    const { title, content, postType = "discussion" } = req.body;

    if (!content || !content.trim()) {
      return res
        .status(400)
        .json({ success: false, message: "Post content is required" });
    }

    const newPost = await dbHelpers.insertOne("communityPosts", {
      title: title || "",
      content: content.trim(),
      groupId: id,
      userId: req.user.id,
      postType: postType || "discussion",
      isActive: true,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    res.status(201).json({
      success: true,
      data: {
        ...newPost,
        userName: req.user.name || "You",
        author: req.user.name || "You",
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/study-groups/:id/posts/:postId
// @desc    Get single post with comments
router.get("/:id/posts/:postId", optionalAuth, async (req, res) => {
  try {
    const { id, postId } = req.params;
    const access = await requireStudyGroupAccess(id, req.user);
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }
    const post = await dbHelpers.findById("communityPosts", postId);
    if (!post || String(post.groupId) !== String(id)) {
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    }

    const comments = await dbHelpers.find("communityComments", {
      postId,
      isActive: true,
    });
    const commentsWithUser = await Promise.all(
      (comments || []).map(async (c) => {
        const user = await dbHelpers.findById("users", c.userId || c.user_id);
        return {
          ...c,
          userName: user?.name || "Student",
        };
      }),
    );

    res.json({
      success: true,
      data: {
        ...post,
        comments: commentsWithUser,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/:id/posts/:postId/comments
// @desc    Add a comment to a group post
router.post(
  "/:id/posts/:postId/comments",
  protect,
  sanitizeUserContent(),
  async (req, res) => {
    try {
      const { id, postId } = req.params;
      const { content } = req.body;

      if (!content || !content.trim()) {
        return res
          .status(400)
          .json({ success: false, message: "Comment content is required" });
      }

      const access = await requireStudyGroupAccess(id, req.user, {
        requireMembership: true,
      });
      if (!access.ok) {
        return res
          .status(access.status)
          .json({ success: false, message: access.message });
      }

      const post = await dbHelpers.findById("communityPosts", postId);
      if (!post || String(post.groupId) !== String(id)) {
        return res
          .status(404)
          .json({ success: false, message: "Post not found" });
      }

      const comment = await dbHelpers.insertOne("communityComments", {
        postId,
        userId: req.user.id,
        content: content.trim(),
        isActive: true,
        createdAt: new Date().toISOString(),
      });

      res.status(201).json({
        success: true,
        data: {
          ...comment,
          userName: req.user.name || "You",
        },
      });
    } catch (error) {
      res
        .status(500)
        .json({ success: false, message: sanitizeErrorMessage(error) });
    }
  },
);

// @route   POST /api/study-groups/:id/posts/:postId/like
// @desc    Like / toggle upvote on a group post
router.post("/:id/posts/:postId/like", protect, async (req, res) => {
  try {
    const { id, postId } = req.params;
    const access = await requireStudyGroupAccess(id, req.user, {
      requireMembership: true,
    });
    if (!access.ok) {
      return res
        .status(access.status)
        .json({ success: false, message: access.message });
    }
    const post = await dbHelpers.findById("communityPosts", postId);
    if (!post || String(post.groupId) !== String(id)) {
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    }

    const currentLikes = Number(post.likes ?? post.upvotes ?? 0);
    const updated = await dbHelpers.updateById("communityPosts", postId, {
      likes: currentLikes + 1,
      upvotes: currentLikes + 1,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      success: true,
      data: updated,
      message: "Post liked successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   PUT /api/study-groups/:id/posts/:postId/pin
// @desc    Pin / unpin a group post
router.put("/:id/posts/:postId/pin", protect, async (req, res) => {
  try {
    const { id, postId } = req.params;
    const post = await dbHelpers.findById("communityPosts", postId);
    if (!post || String(post.groupId) !== String(id)) {
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    }

    // Verify requester is author or group admin
    const requesterMember = await dbHelpers.findOne("studyGroupMembers", {
      groupId: id,
      userId: req.user.id,
      isActive: { $ne: false },
    });
    const hasAuthor = Boolean(post.userId || post.authorId);
    const isAuthor = hasAuthor
      ? idsMatch(post.userId || post.authorId, req.user.id)
      : false;
    const isGroupAdmin = requesterMember?.role === "admin" || req.user?.isAdmin;
    if (!isAuthor && !isGroupAdmin) {
      return res.status(403).json({
        success: false,
        message: "Not authorized to pin posts in this group",
      });
    }

    const isPinned = Boolean(post.isPinned ?? post.is_pinned ?? false);
    const updated = await dbHelpers.updateById("communityPosts", postId, {
      isPinned: !isPinned,
      is_pinned: !isPinned,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      success: true,
      data: updated,
      message: !isPinned
        ? "Post pinned successfully"
        : "Post unpinned successfully",
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/matchmaker/find-peers
// @desc    Match candidate with peer learners based on target exam and complementary strengths
// @access  Protected
router.post("/matchmaker/find-peers", protect, async (req, res) => {
  try {
    const user = req.user;
    const {
      targetExam,
      strongSubject,
      weakSubject,
      preferredSlot,
      limit = 5,
    } = req.body;

    const candidateProfile = {
      id: user.id,
      name: user.name,
      targetExam: targetExam || user.target_exam || "SSC CGL",
      strongSubject: strongSubject || "Quantitative Aptitude",
      weakSubject: weakSubject || "General Awareness",
      preferredSlot: preferredSlot || "Evening",
    };

    // Candidate pool: users or studyGroup members
    const pool = await dbHelpers
      .find("users", { is_active: true })
      .catch(() => []);
    const matches = findPeerMatches(candidateProfile, pool, Number(limit));

    res.json({
      success: true,
      data: {
        profile: candidateProfile,
        matches,
      },
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/duels/create
// @desc    Create a 1v1 live rapid-fire quiz duel challenge
// @access  Protected
router.post("/duels/create", protect, async (req, res) => {
  try {
    const initiator = { id: req.user.id, name: req.user.name || "Player 1" };
    const { opponentId, opponentName, subject } = req.body;

    if (!opponentId) {
      return res
        .status(400)
        .json({ success: false, message: "opponentId is required" });
    }

    const opponent = {
      id: opponentId,
      name: opponentName || `Player #${opponentId}`,
    };
    const subjectKey = typeof subject === "string" ? subject.trim() : "";
    if (!subjectKey || subjectKey.length > 160) {
      return res
        .status(400)
        .json({ success: false, message: "Select a subject for the duel." });
    }
    // Both participants must be allowed to see the questions. Use only shared
    // free practice content, excluding live and paid placements.
    const { rows } = await pool.query(
      `SELECT q.id, q.question_text, q.options, q.correct_option, q.option_ids,
              q.correct_option_ids, q.question_type, q.type, s.name AS subject_name
         FROM questions q
         JOIN subjects s ON s.id = q.subject_id
        WHERE (s.slug = $1 OR s.public_id = $1 OR lower(s.name) = lower($1))
          AND s.is_active = true AND NOT COALESCE(s.is_deleted, false)
          AND q.is_practice = true AND q.is_active = true
          AND NOT COALESCE(q.is_deleted, false)
          AND q.status IN ('published', 'active') AND q.moderation_status = 'approved'
          AND q.passage_id IS NULL AND q.image_asset_id IS NULL
          AND NOT (COALESCE(q.tags, ARRAY[]::text[]) @> ARRAY['pro']::text[])
          AND COALESCE(q.source_config->>'isPro', 'false') <> 'true'
          AND NOT ${proQuestionTestSql("q.id")}
          AND NOT ${liveQuestionTestSql("q.id")}
          AND NOT EXISTS (
            SELECT 1 FROM study_materials sm
            WHERE sm.id = q.study_material_id AND sm.is_pro = true
          )
          ORDER BY q.id DESC LIMIT 60`,
      [subjectKey],
    );
    const candidates = rows.flatMap((q) => {
      if (
        getQuestionResponseType(q) !== "choice" ||
        isMultipleChoiceKey(q) ||
        !String(q.question_text || "").trim() ||
        !Array.isArray(q.options) ||
        q.options.length < 2 ||
        new Set(q.options).size !== q.options.length ||
        !q.options.every(
          (option) => typeof option === "string" && option.trim(),
        ) ||
        (q.correct_option_ids?.length ?? 0) > 1
      )
        return [];
      const correctOption =
        q.correct_option_ids?.length === 1
          ? q.option_ids?.indexOf(q.correct_option_ids[0])
          : Number(q.correct_option);
      if (
        !Number.isInteger(correctOption) ||
        correctOption < 0 ||
        correctOption >= q.options.length
      )
        return [];
      return [
        { id: q.id, text: q.question_text, options: q.options, correctOption },
      ];
    });
    const duelSize = 5;
    if (candidates.length < duelSize) {
      return res.status(422).json({
        success: false,
        message: "Not enough published practice questions for this subject.",
      });
    }
    for (let i = 0; i < duelSize; i += 1) {
      const j = randomInt(i, candidates.length);
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    const duel = createQuizDuel(initiator, opponent, {
      subject: rows[0].subject_name,
      questions: candidates.slice(0, duelSize),
    });
    const sanitizedDuel = {
      ...duel,
      questions: (duel.questions || []).map(
        ({ correctOption: _co, ...rest }) => rest,
      ),
    };

    res.status(201).json({
      success: true,
      data: sanitizedDuel,
    });
  } catch (error) {
    res
      .status(500)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   GET /api/study-groups/duels/:duelId
// @desc    Get duel state and current participant scores
// @access  Protected
router.get("/duels/:duelId", protect, async (req, res) => {
  try {
    const duel = getDuelStatus(req.params.duelId, req.user.id);
    res.json({
      success: true,
      data: duel,
    });
  } catch (error) {
    res
      .status(error?.status || 404)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

// @route   POST /api/study-groups/duels/:duelId/answer
// @desc    Submit answer in active 1v1 quiz duel
// @access  Protected
router.post("/duels/:duelId/answer", protect, async (req, res) => {
  try {
    const { duelId } = req.params;
    const { questionIndex, selectedOption, responseTimeMs } = req.body;

    const result = submitDuelAnswer(duelId, req.user.id, {
      questionIndex,
      selectedOption,
      responseTimeMs,
    });

    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    res
      .status(400)
      .json({ success: false, message: sanitizeErrorMessage(error) });
  }
});

export default router;
