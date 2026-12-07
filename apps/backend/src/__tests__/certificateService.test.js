import { jest, describe, it, expect, beforeEach } from "@jest/globals";

const mockPoolQuery = jest.fn();

jest.unstable_mockModule(
  "../infrastructure/database/postgres-helpers.js",
  () => ({
    pool: { query: (...args) => mockPoolQuery(...args) },
    dbHelpers: {},
    withTransaction: (fn) => fn({ query: mockPoolQuery }),
  }),
);

const { default: certificateService } =
  await import("../services/certificateService.js");

describe("CertificateService", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    // Default: all pool.query calls return empty rows (covers ensureTable DDL)
    mockPoolQuery.mockResolvedValue({ rows: [] });
  });

  describe("verifyCertificate", () => {
    it("returns isValid:false when hash is empty string", async () => {
      const result = await certificateService.verifyCertificate("");
      expect(result.isValid).toBe(false);
    });

    it("returns isValid:false when hash is null", async () => {
      const result = await certificateService.verifyCertificate(null);
      expect(result.isValid).toBe(false);
    });

    it("returns isValid:false when hash is undefined", async () => {
      const result = await certificateService.verifyCertificate(undefined);
      expect(result.isValid).toBe(false);
    });

    it("returns isValid:false when hash is not a string", async () => {
      const result = await certificateService.verifyCertificate(12345);
      expect(result.isValid).toBe(false);
    });

    it("returns isValid:false when hash is an object", async () => {
      const result = await certificateService.verifyCertificate({
        hash: "abc",
      });
      expect(result.isValid).toBe(false);
    });

    it("returns isValid:false when no certificate found in DB", async () => {
      mockPoolQuery.mockResolvedValue({ rows: [] });
      const result = await certificateService.verifyCertificate("abcdef123456");
      expect(result.isValid).toBe(false);
      expect(result.message).toContain("not found");
    });

    it("returns isValid:true with certificate data when found", async () => {
      mockPoolQuery.mockResolvedValue({
        rows: [
          {
            attempt_id: 42,
            user_id: 1,
            test_id: 10,
            hash: "abcdef123456",
            salt: "somesalt",
            recipient_name: "Test Student",
            test_title: "Mock Test",
            score: 80,
            total_marks: 100,
            percentage: 80,
            issued_at: "2025-01-01T00:00:00Z",
            user_name: "Test Student",
          },
        ],
      });
      const result = await certificateService.verifyCertificate("abcdef123456");
      expect(result.isValid).toBe(true);
      expect(result.certificateId).toContain("CERT-42");
      expect(result.recipientName).toBe("Test Student");
    });
  });

  describe("generateCertificate", () => {
    it("returns 404 when attempt does not exist", async () => {
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });

      const result = await certificateService.generateCertificate(999, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(404);
    });

    it("generates certificate when attempt exists", async () => {
      const attemptRow = {
        attempt_id: 1,
        user_id: 1,
        test_id: 10,
        score: 85,
        passing_marks: 40,
        is_completed: true,
        status: "completed",
        total_marks: 100,
        submitted_at: "2025-06-01T10:00:00Z",
        created_at: "2025-06-01T09:00:00Z",
        test_title: "Physics Mock",
        user_name: "Alice",
        user_email: "alice@test.com",
      };

      // Insert returns the stored row, including the generated verification hash.
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [attemptRow] }) // attempt lookup
        .mockResolvedValueOnce({ rows: [] })
        .mockImplementationOnce((_sql, params) => ({
          rows: [
            {
              ...attemptRow,
              hash: params[3],
              recipient_name: params[5],
              percentage: params[9],
              issued_at: attemptRow.submitted_at,
            },
          ],
        }));

      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(true);
      expect(result.data.verificationHash).toHaveLength(64);
      expect(result.data.recipientName).toBe("Alice");
      expect(result.data.testTitle).toBe("Physics Mock");
      expect(result.data.percentage).toBe(85);
    });

    it("reuses a certificate on repeated requests", async () => {
      const attemptRow = {
        attempt_id: 1,
        user_id: 1,
        test_id: 10,
        score: 85,
        passing_marks: 40,
        is_completed: true,
        status: "completed",
        total_marks: 100,
        submitted_at: "2025-06-01T10:00:00Z",
        created_at: "2025-06-01T09:00:00Z",
        test_title: "Physics Mock",
        user_name: "Alice",
      };

      const stored = { ...attemptRow, hash: "a".repeat(64), percentage: 85 };
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [attemptRow] })
        .mockResolvedValueOnce({ rows: [stored] })
        .mockResolvedValueOnce({ rows: [attemptRow] })
        .mockResolvedValueOnce({ rows: [stored] });
      const cert1 = await certificateService.generateCertificate(1, 1);
      const cert2 = await certificateService.generateCertificate(1, 1);
      expect(cert1.data.verificationHash).toBe(cert2.data.verificationHash);
      expect(
        mockPoolQuery.mock.calls.every(([sql]) => !sql.includes("INSERT")),
      ).toBe(true);
    });

    const completedAttempt = {
      attempt_id: 1,
      user_id: 1,
      test_id: 10,
      score: 85,
      passing_marks: 40,
      is_completed: true,
      status: "completed",
      total_marks: 100,
      submitted_at: "2025-06-01T10:00:00Z",
      test_title: "Physics Mock",
      user_name: "Alice",
    };

    it("denies an attempt that was never completed", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ ...completedAttempt, is_completed: false }],
      });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
      expect(
        mockPoolQuery.mock.calls.every(([sql]) => !sql.includes("INSERT")),
      ).toBe(true);
    });

    it("denies an attempt that was never submitted", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ ...completedAttempt, submitted_at: null }],
      });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
    });

    it("denies an attempt whose status is not completed", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ ...completedAttempt, status: "in_progress" }],
      });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
    });

    it("denies an attempt scoring below the configured passing mark", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ ...completedAttempt, score: 30 }],
      });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
    });

    it("denies an attempt when the test has no configured passing mark", async () => {
      mockPoolQuery.mockResolvedValueOnce({
        rows: [{ ...completedAttempt, passing_marks: null }],
      });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
    });

    it("denies reissue when the attempt's certificate was revoked", async () => {
      mockPoolQuery
        .mockResolvedValueOnce({ rows: [completedAttempt] })
        .mockResolvedValueOnce({
          rows: [
            {
              ...completedAttempt,
              hash: "b".repeat(64),
              is_revoked: true,
            },
          ],
        });
      const result = await certificateService.generateCertificate(1, 1);
      expect(result.success).toBe(false);
      expect(result.statusCode).toBe(409);
      expect(
        mockPoolQuery.mock.calls.every(([sql]) => !sql.includes("INSERT")),
      ).toBe(true);
    });
  });

  describe("revokeCertificate", () => {
    it("successfully revokes an active certificate", async () => {
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery.mockResolvedValueOnce({ rows: [{ id: 42 }] });

      const result = await certificateService.revokeCertificate(
        "abcdef1234567890abcdef",
      );
      expect(result).toBe(true);

      const updateCall = mockPoolQuery.mock.calls[0];
      expect(updateCall[0]).toContain(
        "UPDATE certificates SET is_revoked = TRUE",
      );
      expect(updateCall[1][0]).toBe("abcdef1234567890abcdef");
    });

    it("returns false when certificate does not exist or already revoked", async () => {
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery.mockResolvedValueOnce({ rows: [] });

      const result =
        await certificateService.revokeCertificate("nonexistent_hash");
      expect(result).toBe(false);
    });

    it("returns false gracefully when DB update throws an error", async () => {
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery.mockRejectedValueOnce(new Error("Connection reset"));

      const result = await certificateService.revokeCertificate("some_hash");
      expect(result).toBe(false);
    });
  });

  describe("DB error resilience in verifyCertificate", () => {
    it("returns system unavailable message when DB query throws error", async () => {
      certificateService.ensureTable = jest.fn().mockResolvedValue(undefined);
      mockPoolQuery.mockRejectedValueOnce(new Error("DB unreachable"));

      const result = await certificateService.verifyCertificate("abcdef123456");
      expect(result.isValid).toBe(false);
      expect(result.message).toBe(
        "Certificate verification system unavailable",
      );
    });
  });
});
