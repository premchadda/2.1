import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockFindById = jest.fn();
const mockFindOne = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    dbHelpers: {
      findById: (...args) => mockFindById(...args),
      findOne: (...args) => mockFindOne(...args),
    },
    pool: { query: jest.fn() },
  }),
);

const { requireStudyGroupAccess, requireCommunityGroupAccess } =
  await import("../services/core/groupAccess.js");
const { authorizeStudyGroupRoom } =
  await import("../infrastructure/websocket/studyGroupRoomAccess.js");

describe("Shared group membership access", () => {
  beforeEach(() => {
    jest.resetAllMocks();
  });

  describe("requireStudyGroupAccess", () => {
    it("returns 401 for anonymous access to a private study group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: true,
        isActive: true,
      });

      const access = await requireStudyGroupAccess(10, null);

      expect(access.ok).toBe(false);
      expect(access.status).toBe(401);
      expect(mockFindOne).not.toHaveBeenCalled();
    });

    it("returns 403 for an authenticated non-member of a private study group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: true,
        isActive: true,
      });
      mockFindOne.mockResolvedValueOnce(null);

      const access = await requireStudyGroupAccess(10, { id: 1 });

      expect(access.ok).toBe(false);
      expect(access.status).toBe(403);
    });

    it("allows members of a private study group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: true,
        isActive: true,
      });
      mockFindOne.mockResolvedValueOnce({ id: 5, groupId: 10, userId: 1 });

      const access = await requireStudyGroupAccess(10, { id: 1 });

      expect(access.ok).toBe(true);
      expect(access.isMember).toBe(true);
    });

    it("allows anonymous reads of a public study group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: false,
        isActive: true,
      });

      const access = await requireStudyGroupAccess(10, null);

      expect(access.ok).toBe(true);
    });

    it("requires membership for writes even in a public study group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: false,
        isActive: true,
      });
      mockFindOne.mockResolvedValueOnce(null);

      const access = await requireStudyGroupAccess(
        10,
        { id: 1 },
        { requireMembership: true },
      );

      expect(access.ok).toBe(false);
      expect(access.status).toBe(403);
    });
  });

  describe("requireCommunityGroupAccess", () => {
    it("returns 401 for anonymous access to a private community group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 3,
        isPublic: false,
        isActive: true,
        members: [7],
      });

      const access = await requireCommunityGroupAccess(3, null);

      expect(access.ok).toBe(false);
      expect(access.status).toBe(401);
    });

    it("returns 403 for an authenticated non-member of a private community group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 3,
        isPublic: false,
        isActive: true,
        members: [7],
      });

      const access = await requireCommunityGroupAccess(3, { id: 1 });

      expect(access.ok).toBe(false);
      expect(access.status).toBe(403);
    });

    it("allows members of a private community group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 3,
        isPublic: false,
        isActive: true,
        members: [1],
      });

      const access = await requireCommunityGroupAccess(3, { id: 1 });

      expect(access.ok).toBe(true);
      expect(access.isMember).toBe(true);
    });

    it("allows anonymous reads of a public community group", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 3,
        isPublic: true,
        isActive: true,
        members: [],
      });

      const access = await requireCommunityGroupAccess(3, null);

      expect(access.ok).toBe(true);
    });
  });

  describe("authorizeStudyGroupRoom (Socket.IO join gate)", () => {
    it("denies a join without a group id", async () => {
      const access = await authorizeStudyGroupRoom({ userId: 1 });

      expect(access.ok).toBe(false);
      expect(access.message).toContain("groupId");
    });

    it("denies an unauthenticated join", async () => {
      const access = await authorizeStudyGroupRoom({ groupId: 10 });

      expect(access.ok).toBe(false);
      expect(access.message).toContain("Authentication required");
    });

    it("denies an authenticated non-member", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: true,
        isActive: true,
      });
      mockFindOne.mockResolvedValueOnce(null);

      const access = await authorizeStudyGroupRoom({
        groupId: 10,
        userId: 1,
      });

      expect(access.ok).toBe(false);
      expect(access.message).toContain("Not a member");
    });

    it("allows a group member to join the room", async () => {
      mockFindById.mockResolvedValueOnce({
        id: 10,
        isPrivate: true,
        isActive: true,
      });
      mockFindOne.mockResolvedValueOnce({ id: 5, groupId: 10, userId: 1 });

      const access = await authorizeStudyGroupRoom({
        groupId: 10,
        userId: 1,
      });

      expect(access.ok).toBe(true);
    });
  });
});
