import { describe, it, expect } from "vitest";
import {
  isUserPro,
  getTestAccessType,
  getSeriesAccessType,
  getTestEntitlement,
  getTestBadges,
  resolveTestCtaState,
} from "../shared/utils/entitlement.js";

describe("Central Entitlement Engine", () => {
  const freeUser = { id: "u-1", email: "free@test.com", passType: "free" };
  const proUser = { id: "u-2", email: "pro@test.com", isProUser: true };
  const adminUser = { id: "u-3", email: "admin@test.com", role: "admin" };
  const proPassUser = {
    id: "u-4",
    email: "pass@test.com",
    passType: "pro_monthly",
  };

  const freeTest = { id: "t-1", title: "Free Mock 1", isFree: true };
  const proTest = { id: "t-2", title: "Pro Mock 2", isPro: true };

  const freeSeries = { id: "s-1", title: "Free SSC CGL Series", isFree: true };
  const proSeries = {
    id: "s-2",
    title: "Premium SSC CGL Pro Series",
    isPro: true,
  };

  describe("isUserPro", () => {
    it("returns false for null/undefined user or free user", () => {
      expect(isUserPro(null)).toBe(false);
      expect(isUserPro(freeUser)).toBe(false);
    });

    it("returns false for a pass that is past its expiry", () => {
      expect(
        isUserPro({
          id: "u-expired",
          passType: "pro_monthly",
          proExpiry: "2020-01-01T00:00:00.000Z",
        }),
      ).toBe(false);
    });

    it("returns true for admin, isProUser, or pro pass users", () => {
      expect(isUserPro(adminUser)).toBe(true);
      expect(isUserPro(proUser)).toBe(true);
      expect(isUserPro(proPassUser)).toBe(true);
    });
  });

  describe("getTestAccessType & getSeriesAccessType", () => {
    it("accurately resolves FREE vs PRO", () => {
      expect(getTestAccessType(freeTest)).toBe("FREE");
      expect(getTestAccessType(proTest)).toBe("PRO");
      expect(getSeriesAccessType(freeSeries)).toBe("FREE");
      expect(getSeriesAccessType(proSeries)).toBe("PRO");
    });
  });

  describe("Series Access ≠ Test Access (Independent Entitlement Matrix)", () => {
    // 1. FREE Series + FREE Test + Free User -> ✅ Can Attempt
    it("Free User can attempt Free Test in Free Series", () => {
      const access = getTestEntitlement({
        test: freeTest,
        user: freeUser,
        series: freeSeries,
      });
      expect(access.canAttempt).toBe(true);
      expect(access.requiresPro).toBe(false);
      expect(access.accessType).toBe("FREE");
    });

    // 2. PRO Series + FREE Test + Free User -> ✅ Can Attempt (CRITICAL: Free test in Pro Series is unlocked)
    it("Free User can attempt Free Test in PRO Series (decoupled entitlement)", () => {
      const access = getTestEntitlement({
        test: freeTest,
        user: freeUser,
        series: proSeries,
      });
      expect(access.canAttempt).toBe(true);
      expect(access.requiresPro).toBe(false);
      expect(access.accessType).toBe("FREE");
    });

    // 3. FREE Series + PRO Test + Free User -> 🔒 Requires Pro
    it("Free User is locked on PRO Test in Free Series", () => {
      const access = getTestEntitlement({
        test: proTest,
        user: freeUser,
        series: freeSeries,
      });
      expect(access.canAttempt).toBe(false);
      expect(access.requiresPro).toBe(true);
      expect(access.accessType).toBe("PRO");
    });

    // 4. PRO Series + PRO Test + Free User -> 🔒 Requires Pro
    it("Free User is locked on PRO Test in Pro Series", () => {
      const access = getTestEntitlement({
        test: proTest,
        user: freeUser,
        series: proSeries,
      });
      expect(access.canAttempt).toBe(false);
      expect(access.requiresPro).toBe(true);
      expect(access.accessType).toBe("PRO");
    });

    // 5. PRO User can attempt both Free & Pro tests in any series
    it("Pro User can attempt all tests in Free or Pro series", () => {
      expect(
        getTestEntitlement({ test: freeTest, user: proUser, series: proSeries })
          .canAttempt,
      ).toBe(true);
      expect(
        getTestEntitlement({ test: proTest, user: proUser, series: proSeries })
          .canAttempt,
      ).toBe(true);
      expect(
        getTestEntitlement({ test: proTest, user: proUser, series: freeSeries })
          .canAttempt,
      ).toBe(true);
    });
  });

  describe("CTA State Resolution", () => {
    it("shows Start Now for Free user on Free test in Pro series", () => {
      const cta = resolveTestCtaState({
        test: freeTest,
        user: freeUser,
        series: proSeries,
        targetTestUrl: "/test/s-2/t-1",
      });
      expect(cta.label).toBe("Start Now");
      expect(cta.requiresPro).toBe(false);
      expect(cta.to).toBe("/test/s-2/t-1");
    });

    it("shows Get Pro Pass for Free user on Pro test in Free series", () => {
      const cta = resolveTestCtaState({
        test: proTest,
        user: freeUser,
        series: freeSeries,
        targetTestUrl: "/test/s-1/t-2",
      });
      expect(cta.label).toBe("👑 Get Pro Pass");
      expect(cta.requiresPro).toBe(true);
      expect(cta.to).toBe("/pass");
    });

    it("shows Login to Unlock for unauthenticated user on Pro test", () => {
      const cta = resolveTestCtaState({
        test: proTest,
        user: null,
        series: freeSeries,
      });
      expect(cta.label).toBe("🔒 Login to Unlock");
      expect(cta.requiresLogin).toBe(true);
      expect(cta.to).toBe("/login");
    });
  });

  describe("getTestBadges", () => {
    it("emits a FREE badge for a free test", () => {
      const badges = getTestBadges({ test: freeTest, user: freeUser });
      expect(badges).toContainEqual({
        key: "access_free",
        label: "FREE",
        variant: "free",
      });
    });

    it("emits a PRO badge with crown icon for a pro test", () => {
      const badges = getTestBadges({ test: proTest, user: freeUser });
      expect(badges).toContainEqual({
        key: "access_pro",
        label: "PRO",
        variant: "pro",
        icon: "crown",
      });
    });

    it("emits LIVE TEST / QUIZ / scheduled / featured / new badges", () => {
      expect(
        getTestBadges({ test: freeTest, user: freeUser, isLive: true }),
      ).toContainEqual({ key: "live", label: "LIVE TEST", variant: "live" });
      expect(
        getTestBadges({
          test: freeTest,
          user: freeUser,
          isLive: true,
          isQuiz: true,
        }),
      ).toContainEqual({ key: "live", label: "LIVE QUIZ", variant: "live" });
      expect(
        getTestBadges({ test: freeTest, user: freeUser, isQuiz: true }),
      ).toContainEqual({ key: "quiz", label: "QUIZ", variant: "quiz" });
      expect(
        getTestBadges({
          test: { ...freeTest, isMustAttempt: true },
          user: freeUser,
        }),
      ).toContainEqual({
        key: "must_attempt",
        label: "MUST ATTEMPT",
        variant: "featured",
      });
      expect(
        getTestBadges({ test: { ...freeTest, isNew: true }, user: freeUser }),
      ).toContainEqual({ key: "new", label: "NEW", variant: "new" });
    });
  });
});
