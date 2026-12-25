import { useState, useEffect, useRef } from "react";
import { Helmet } from "react-helmet-async";
import { logger } from "@trstprep/shared-config";
import { Link } from "react-router-dom";
import { toast } from "react-hot-toast";
import {
  Trophy,
  Medal,
  Star,
  Crown,
  Award,
  Calendar,
  Target,
  Zap,
  GraduationCap,
  AlertTriangle,
  Copy,
  ExternalLink,
} from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import { apiClient } from "../../shared/lib/apiClient";
import {
  getAchievements,
  checkAchievements,
} from "../../shared/lib/dataService";

export default function Achievements() {
  const { user } = useAuth();
  const ownerId = user?.id ?? user?._id;
  return (
    <AchievementView
      key={ownerId == null ? "guest" : String(ownerId)}
      user={user}
    />
  );
}

function AchievementView({ user }) {
  const ownerRequest = useRef(null);
  const hasAccount = Boolean(user);
  const [achievements, setAchievements] = useState([]);
  const [summary, setSummary] = useState({
    earned: 0,
    total: 0,
    percentage: 0,
    recentAchievements: [],
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [certificates, setCertificates] = useState([]);
  const [certsLoading, setCertsLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    ownerRequest.current = controller;
    if (hasAccount) {
      fetchAchievements(controller.signal);
      setCertsLoading(true);
      apiClient
        .get("/api/certificates/my", {
          params: { limit: 20, offset: 0 },
          signal: controller.signal,
        })
        .then((res) => {
          if (controller.signal.aborted) return;
          setCertificates(Array.isArray(res?.data?.data) ? res.data.data : []);
        })
        .catch(() => {
          if (!controller.signal.aborted) setCertificates([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setCertsLoading(false);
        });
    } else {
      setLoading(false);
    }
    return () => controller.abort();
  }, [hasAccount]);

  const fetchAchievements = async (signal) => {
    try {
      setLoading(true);
      setError(null);

      const response = await getAchievements({ signal });
      if (signal?.aborted) return;
      const payload = response.data || {};
      setAchievements(payload.data || []);
      setSummary(
        payload.summary || {
          earned: 0,
          total: 0,
          percentage: 0,
          recentAchievements: [],
        },
      );
    } catch (err) {
      if (signal?.aborted) return;
      logger.error("Failed to fetch achievements:", err);
      setError("Failed to load achievements. Please try again.");
      setAchievements([]);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  const checkNewAchievements = async () => {
    const signal = ownerRequest.current?.signal;
    if (checking || !signal || signal.aborted) return;
    try {
      setChecking(true);
      const response = await checkAchievements({ signal });
      if (signal.aborted) return;
      if (response.data?.success !== true)
        throw new Error("Achievement claim failed");
      const newAchievements = response.data?.newAchievements || [];

      if (newAchievements.length > 0) {
        toast.success(
          `Congratulations! You earned ${newAchievements.length} new achievement${newAchievements.length > 1 ? "s" : ""}!`,
          { duration: 5000, icon: "🏆" },
        );
      } else {
        toast("No new achievements to claim right now.", { icon: "💪" });
      }
      // Even a conflict-safe retry may have been awarded by another tab.
      await fetchAchievements(signal);
    } catch (err) {
      if (signal.aborted) return;
      logger.error("Failed to check achievements:", err);
      toast.error("Unable to check achievements. Please try again.");
    } finally {
      if (!signal.aborted) setChecking(false);
    }
  };

  const _getCategoryIcon = (category) => {
    switch (category) {
      case "milestone":
        return "🎯";
      case "streak":
        return "🔥";
      case "performance":
        return "⭐";
      case "subject":
        return "📚";
      case "special":
        return "🎉";
      case "improvement":
        return "📈";
      case "engagement":
        return "💪";
      default:
        return "🏆";
    }
  };

  const getRarityBorder = (category) => {
    switch (category) {
      case "milestone":
        return "border-gray-300 dark:border-gray-600";
      case "streak":
        return "border-orange-400 dark:border-orange-700";
      case "performance":
        return "border-purple-400 dark:border-purple-700";
      case "subject":
        return "border-blue-400 dark:border-blue-700";
      case "special":
        return "border-pink-400 dark:border-pink-700";
      case "improvement":
        return "border-green-400 dark:border-green-700";
      case "engagement":
        return "border-cyan-400 dark:border-cyan-700";
      default:
        return "border-gray-300 dark:border-gray-600";
    }
  };

  const getRarityColor = (category) => {
    switch (category) {
      case "milestone":
        return "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600";
      case "streak":
        return "bg-orange-100 text-orange-700 dark:bg-orange-950/60 dark:text-orange-300 border-orange-400 dark:border-orange-700";
      case "performance":
        return "bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border-purple-400 dark:border-purple-700";
      case "subject":
        return "bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border-blue-400 dark:border-blue-700";
      case "special":
        return "bg-pink-100 text-pink-700 dark:bg-pink-950/60 dark:text-pink-300 border-pink-400 dark:border-pink-700";
      case "improvement":
        return "bg-green-100 text-green-700 dark:bg-emerald-950/60 dark:text-emerald-300 border-green-400 dark:border-emerald-700";
      case "engagement":
        return "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/60 dark:text-cyan-300 border-cyan-400 dark:border-cyan-700";
      default:
        return "bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300 border-gray-300 dark:border-gray-600";
    }
  };

  const achievementsList = Array.isArray(achievements) ? achievements : [];
  const earnedBadges = achievementsList.filter((b) => b.earned);
  const lockedBadges = achievementsList.filter((b) => !b.earned);

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 py-6 sm:py-8 pb-24 md:pb-10">
      <Helmet>
        <title>Achievements | Trstprep</title>
        <meta
          name="description"
          content="Track your milestones, study streaks, and earned badges across mock tests and practice drills."
        />
      </Helmet>

      <div className="container mx-auto px-4 max-w-5xl">
        {/* Header */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 sm:w-20 sm:h-20 bg-gradient-to-r from-yellow-400 to-orange-500 rounded-full mb-3 sm:mb-4 shadow-md">
            <Trophy
              className="w-8 h-8 sm:w-10 sm:h-10 text-white"
              aria-hidden="true"
            />
          </div>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 dark:text-white mb-2">
            Achievements
          </h1>
          <p className="text-sm sm:text-base text-gray-600 dark:text-gray-400">
            Track your progress and earn badges as you learn
          </p>

          {user && (
            <div className="mt-4 flex justify-center gap-2">
              <button
                type="button"
                onClick={checkNewAchievements}
                disabled={checking}
                className="min-h-[44px] px-5 py-2.5 bg-brand-start text-white rounded-xl font-semibold text-sm hover:opacity-90 transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-start focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900"
              >
                {checking ? "Checking..." : "Check for New Achievements"}
              </button>
            </div>
          )}
        </div>

        {/* Error Message */}
        {error && (
          <div
            role="alert"
            className="mb-6 p-4 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl flex flex-wrap items-center gap-3"
          >
            <AlertTriangle
              className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0"
              aria-hidden="true"
            />
            <p className="text-sm text-red-700 dark:text-red-300 flex-1 min-w-0">
              {error}
            </p>
            <button
              type="button"
              onClick={() => fetchAchievements()}
              className="min-h-[40px] px-3 py-1.5 rounded-lg text-sm font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
            >
              Retry
            </button>
          </div>
        )}

        {/* Stats Overview */}
        {user && !loading && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 sm:mb-8">
            {[
              {
                icon: Target,
                color: "text-brand-start",
                value: summary.earned,
                label: "Badges Earned",
              },
              {
                icon: Star,
                color: "text-yellow-500",
                value: summary.total,
                label: "Total Badges",
              },
              {
                icon: Zap,
                color: "text-orange-500",
                value: `${summary.percentage}%`,
                label: "Completion",
              },
              {
                icon: Crown,
                color: "text-purple-500",
                value: earnedBadges.length,
                label: "Unlocked",
              },
            ].map((stat, idx) => (
              <div
                key={stat.label}
                style={{ "--card-index": idx }}
                className="card-enter bg-white dark:bg-gray-800 p-4 sm:p-5 rounded-xl text-center border border-gray-200/80 dark:border-gray-700 shadow-sm"
              >
                <stat.icon
                  className={`w-7 h-7 sm:w-8 sm:h-8 ${stat.color} mx-auto mb-2`}
                  aria-hidden="true"
                />
                <p className="text-xl sm:text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white font-mono tabular-nums">
                  {stat.value}
                </p>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5">
                  {stat.label}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Login Required */}
        {!user && (
          <div className="text-center py-6 sm:py-8 px-4 bg-white dark:bg-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-700 mb-6">
            <Award
              className="w-14 h-14 text-gray-300 dark:text-gray-600 mx-auto mb-3"
              aria-hidden="true"
            />
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">
              Sign in to track achievements
            </h2>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-5">
              Create an account to earn badges and certificates as you learn.
            </p>
            <div className="flex flex-wrap gap-3 justify-center">
              <Link
                to="/login"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-brand-start text-white rounded-xl font-semibold text-sm hover:opacity-90 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-start focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-800"
              >
                Sign In
              </Link>
              <Link
                to="/signup"
                className="min-h-[44px] inline-flex items-center justify-center px-6 py-2.5 bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-xl font-semibold text-sm hover:bg-gray-300 dark:hover:bg-gray-600 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-start"
              >
                Sign Up
              </Link>
            </div>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div role="status" aria-busy="true" aria-label="Loading achievements">
            <span className="sr-only">Loading achievements...</span>

            {/* Stats Summary Strip Skeleton */}
            <div
              aria-hidden="true"
              className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6 sm:mb-8"
            >
              {[1, 2, 3, 4].map((stat) => (
                <div
                  key={stat}
                  className="bg-white dark:bg-gray-800 p-4 sm:p-5 rounded-xl flex flex-col items-center gap-2 border border-gray-100 dark:border-gray-700"
                >
                  <div className="w-8 h-8 rounded-full skeleton-enhanced" />
                  <div className="h-7 w-12 rounded skeleton-enhanced" />
                  <div className="h-3.5 w-20 rounded skeleton-enhanced" />
                </div>
              ))}
            </div>

            {/* Badge Card Grid Skeleton */}
            <div aria-hidden="true" className="mb-6 sm:mb-8">
              <div className="h-7 w-48 rounded-lg skeleton-enhanced mb-5" />
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((badge) => (
                  <div
                    key={badge}
                    className="bg-white dark:bg-gray-800 p-4 rounded-xl border border-gray-200 dark:border-gray-700 flex flex-col items-center gap-2"
                  >
                    <div className="w-10 h-10 rounded-full skeleton-enhanced" />
                    <div className="h-4 w-20 rounded skeleton-enhanced" />
                    <div className="h-3 w-full rounded skeleton-enhanced" />
                    <div className="w-full h-1.5 rounded-full skeleton-enhanced mt-1" />
                    <div className="h-3 w-14 rounded skeleton-enhanced" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Badges Section */}
        {user && !loading && (
          <>
            {/* Earned Badges */}
            {earnedBadges.length > 0 && (
              <div className="mb-6 sm:mb-8">
                <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-4 sm:mb-5 flex items-center gap-2">
                  <Medal
                    className="w-6 h-6 text-yellow-500 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    Earned Badges (
                    <span className="font-mono tabular-nums">
                      {earnedBadges.length}
                    </span>
                    )
                  </span>
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                  {earnedBadges.map((badge, idx) => (
                    <div
                      key={badge.id}
                      style={{ "--card-index": idx }}
                      className={`card-enter bg-white dark:bg-gray-800 p-4 rounded-xl text-center border-2 shadow-sm ${getRarityBorder(badge.category)}`}
                    >
                      <div className="text-2xl sm:text-3xl mb-2">
                        {badge.icon}
                      </div>
                      <h3 className="font-semibold text-gray-900 dark:text-white text-sm">
                        {badge.title}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
                        {badge.description}
                      </p>
                      <div className="mt-2">
                        <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                          <div
                            className="bg-green-500 h-1.5 rounded-full"
                            style={{ width: "100%" }}
                          ></div>
                        </div>
                        <p className="text-xs text-green-600 dark:text-green-400 mt-1 font-medium">
                          Completed
                        </p>
                      </div>
                      {badge.earnedAt && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 font-mono tabular-nums">
                          {new Date(badge.earnedAt).toLocaleDateString(
                            "en-IN",
                            { day: "numeric", month: "short" },
                          )}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Locked Badges */}
            {lockedBadges.length > 0 && (
              <div className="mb-6 sm:mb-8">
                <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-4 sm:mb-5 flex items-center gap-2">
                  <Star
                    className="w-6 h-6 text-gray-400 dark:text-gray-500 shrink-0"
                    aria-hidden="true"
                  />
                  <span>
                    Unearned Badges (
                    <span className="font-mono tabular-nums">
                      {lockedBadges.length}
                    </span>
                    )
                  </span>
                </h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
                  {lockedBadges.map((badge, idx) => (
                    <div
                      key={badge.id}
                      style={{ "--card-index": idx }}
                      className="card-enter bg-gray-100 dark:bg-gray-800/80 p-4 rounded-xl text-center border-2 border-dashed border-gray-300 dark:border-gray-600"
                    >
                      <div
                        className={`text-2xl sm:text-3xl mb-2 ${badge.claimable ? "" : "opacity-50 grayscale"}`}
                      >
                        {badge.icon}
                      </div>
                      <h3 className="font-semibold text-gray-700 dark:text-gray-300 text-sm">
                        {badge.title}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 line-clamp-2">
                        {badge.description}
                      </p>
                      {badge.trackingReason ? (
                        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
                          {badge.trackingReason === "not-tracked"
                            ? "Progress not tracked yet"
                            : "Progress temporarily unavailable"}
                        </p>
                      ) : (
                        <div className="mt-2">
                          <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-1.5">
                            <div
                              className="bg-brand-start h-1.5 rounded-full"
                              style={{ width: `${badge.progress || 0}%` }}
                            ></div>
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 font-mono tabular-nums">
                            {badge.requirement?.count
                              ? `${badge.currentValue ?? 0} / ${badge.requirement.count}`
                              : `${badge.currentValue ?? 0} earned`}
                          </p>
                          {badge.claimable && (
                            <p className="mt-1 text-xs font-semibold text-green-700 dark:text-emerald-400">
                              Ready to claim
                            </p>
                          )}
                          {!badge.claimable && badge.progress === 100 && (
                            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                              Badge currently unavailable
                            </p>
                          )}
                        </div>
                      )}
                      <span
                        className={`inline-block text-xs px-2 py-0.5 rounded-full mt-2 border ${getRarityColor(badge.category)}`}
                      >
                        {badge.category}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Recent Achievements */}
            {summary.recentAchievements &&
              summary.recentAchievements.length > 0 && (
                <div className="mb-6 sm:mb-8">
                  <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-4 sm:mb-5 flex items-center gap-2">
                    <GraduationCap
                      className="w-6 h-6 text-brand-start shrink-0"
                      aria-hidden="true"
                    />
                    <span>Recent Achievements</span>
                  </h2>
                  <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
                    {summary.recentAchievements
                      .slice(0, 3)
                      .map((achievement, index) => (
                        <div
                          key={index}
                          style={{ "--card-index": index }}
                          className="card-enter bg-white dark:bg-gray-800 rounded-xl overflow-hidden shadow-md border border-gray-200/80 dark:border-gray-700"
                        >
                          <div className="bg-gradient-to-r from-brand-start to-brand-end p-4">
                            <div className="text-2xl sm:text-3xl mb-2">
                              {achievement.icon}
                            </div>
                            <h3 className="text-white font-bold text-lg">
                              {achievement.title}
                            </h3>
                          </div>
                          <div className="p-5">
                            <p className="text-gray-600 dark:text-gray-300 text-sm mb-4">
                              {achievement.description}
                            </p>
                            <div className="flex items-center justify-between">
                              <span className="text-xs text-gray-500 dark:text-gray-400 flex items-center gap-1 font-mono tabular-nums">
                                <Calendar
                                  className="w-3 h-3"
                                  aria-hidden="true"
                                />
                                {achievement.earnedAt
                                  ? new Date(
                                      achievement.earnedAt,
                                    ).toLocaleDateString("en-IN", {
                                      day: "numeric",
                                      month: "short",
                                      year: "numeric",
                                    })
                                  : "Recently"}
                              </span>
                              <span className="text-xs px-2.5 py-1 bg-green-100 dark:bg-emerald-950/60 text-green-700 dark:text-emerald-300 rounded-full font-semibold">
                                Earned
                              </span>
                            </div>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
          </>
        )}

        {/* Verified Completion Certificates */}
        {hasAccount && (
          <section className="mt-8 bg-white dark:bg-gray-800 rounded-xl border border-gray-200/80 dark:border-gray-700 p-5 sm:p-6">
            <div className="flex items-center justify-between gap-3 mb-4">
              <div className="flex items-center gap-2">
                <GraduationCap
                  className="w-5 h-5 text-brand-start shrink-0"
                  aria-hidden="true"
                />
                <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                  Verified Certificates
                </h2>
              </div>
              <span className="text-xs font-semibold text-gray-500 dark:text-gray-400">
                {certificates.length} earned
              </span>
            </div>

            {certsLoading ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 py-3">
                Loading certificates...
              </p>
            ) : certificates.length === 0 ? (
              <p className="text-sm text-gray-500 dark:text-gray-400 py-3">
                Complete a mock test meeting the passing mark to earn a
                verifiable certificate.
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {certificates.map((cert) => {
                  const verifyUrl = `${window.location.origin}${cert.verificationUrl}`;
                  return (
                    <div
                      key={cert.certificateId}
                      className="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/60 p-4 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <p className="text-[11px] font-mono font-bold text-brand-start">
                          {cert.certificateId}
                        </p>
                        <h3 className="text-sm font-bold text-gray-900 dark:text-white mt-1 line-clamp-2">
                          {cert.testTitle || "Competitive Exam Mock"}
                        </h3>
                        <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
                          Score: {cert.score}/{cert.totalMarks} (
                          {cert.percentage}%)
                        </p>
                        {cert.issuedAt && (
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 font-mono">
                            {new Date(cert.issuedAt).toLocaleDateString(
                              "en-IN",
                              {
                                day: "numeric",
                                month: "short",
                                year: "numeric",
                              },
                            )}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
                        <button
                          type="button"
                          onClick={() => {
                            if (navigator.clipboard?.writeText) {
                              navigator.clipboard
                                .writeText(verifyUrl)
                                .then(() =>
                                  toast.success("Verification link copied"),
                                )
                                .catch(() =>
                                  toast.error("Could not copy link"),
                                );
                            }
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700"
                        >
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Copy Link
                        </button>
                        <a
                          href={cert.verificationUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-brand-start hover:underline"
                        >
                          <ExternalLink
                            className="w-3.5 h-3.5"
                            aria-hidden="true"
                          />
                          Verify
                        </a>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
