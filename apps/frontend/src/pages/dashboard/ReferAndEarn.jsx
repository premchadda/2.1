import { useState, useEffect, useRef } from "react";
import { Helmet } from "react-helmet-async";
import { logger } from "@trstprep/shared-config";
import {
  Gift,
  Users,
  Share2,
  Trophy,
  Copy,
  CheckCircle,
  MessageCircle,
  Mail,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "react-hot-toast";
import { useAuth } from "../../shared/providers/AuthContext";
// NOTE: dataService default-exports the shared axios instance (apiClient).
import apiClient from "../../shared/lib/dataService";

export default function ReferAndEarn() {
  const { user } = useAuth();
  const accountId = user?.id ?? user?._id ?? null;
  return <ReferralPage key={accountId ?? "guest"} accountId={accountId} />;
}

function ReferralPage({ accountId }) {
  const [referralCode, setReferralCode] = useState("");
  const [copied, setCopied] = useState(false);
  const [stats, setStats] = useState({
    totalReferrals: 0,
    totalEarnings: 0,
    pendingRewards: 0,
    usedDiscount: 0,
  });
  const [loading, setLoading] = useState(accountId !== null);

  useEffect(() => {
    if (accountId === null) return;
    const controller = new AbortController();
    fetchReferralData(controller.signal);
    return () => controller.abort();
  }, [accountId]);

  const fetchReferralData = async (signal) => {
    try {
      setLoading(true);
      const response = await apiClient.get("/api/referrals", { signal });
      if (signal?.aborted) return;
      if (response.data?.success) {
        const { referralCode: code, stats: referralStats } = response.data.data;
        if (code) setReferralCode(code);
        if (referralStats)
          setStats({
            totalReferrals: referralStats.totalReferrals || 0,
            totalEarnings: referralStats.totalEarnings || 0,
            pendingRewards: referralStats.pendingRewards || 0,
            usedDiscount: referralStats.successfulReferrals || 0,
          });
      }
    } catch (error) {
      if (error.name === "AbortError" || signal?.aborted) return;
      logger.error("Failed to fetch referral data:", error);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  };

  const copiedTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(referralCode);
      clearTimeout(copiedTimerRef.current);
      setCopied(true);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Could not copy the code. Select it to copy manually.");
    }
  };

  const {
    data: referralConfig,
    isPending,
    isError,
  } = useQuery({
    queryKey: ["referral-config"],
    queryFn: async ({ signal }) => {
      const res = await apiClient.get("/api/referrals/config", { signal });
      return res.data?.data;
    },
    staleTime: 1000 * 60 * 30,
    retry: false,
  });

  const rewards = Array.isArray(referralConfig?.rewards)
    ? referralConfig.rewards.filter(
        (tier) =>
          tier && typeof tier === "object" && Number(tier.referrals) > 0,
      )
    : [];
  const firstTier = rewards.find((tier) => Number(tier.referrals) === 1);
  const friendDiscount =
    !isError &&
    typeof firstTier?.discount === "string" &&
    /^\d+(?:\.\d+)?%$/.test(firstTier.discount) &&
    Number.parseFloat(firstTier.discount) > 0 &&
    Number.parseFloat(firstTier.discount) <= 100
      ? firstTier.discount
      : null;

  const handleShare = (platform) => {
    if (!referralCode) return;
    const text = friendDiscount
      ? `Join Trstprep and get ${friendDiscount} off on qualifying plans! Use my referral code: ${referralCode}`
      : `Join Trstprep with my referral code: ${referralCode}`;

    if (platform === "whatsapp") {
      const newWindow = window.open(
        `https://wa.me/?text=${encodeURIComponent(text)}`,
        "_blank",
        "noopener",
      );
      if (newWindow) newWindow.opener = null;
    } else if (platform === "mail") {
      const newWindow = window.open(
        `mailto:?subject=Join Trstprep&body=${encodeURIComponent(text)}`,
        "_blank",
        "noopener",
      );
      if (newWindow) newWindow.opener = null;
    } else if (platform === "twitter") {
      const newWindow = window.open(
        `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
        "_blank",
        "noopener",
      );
      if (newWindow) newWindow.opener = null;
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-slate-950 py-6 sm:py-8 pb-24 md:pb-10">
      <Helmet>
        <title>Refer & Earn | Trstprep</title>
        <meta
          name="description"
          content="Invite friends to Trstprep with your referral code and check current referral terms."
        />
      </Helmet>

      <div className="max-w-4xl mx-auto px-3 sm:px-4">
        {/* Header */}
        <div className="text-center mb-6 sm:mb-8">
          <div className="inline-flex items-center gap-2 bg-green-100 dark:bg-emerald-950/60 text-green-700 dark:text-emerald-300 border border-green-200/70 dark:border-emerald-800/60 px-4 py-1.5 rounded-full mb-3 sm:mb-4">
            <Gift className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />
            <span className="font-semibold text-sm">Refer & Earn</span>
          </div>
          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-gray-900 dark:text-white mb-3">
            Invite Friends, Earn Rewards!
          </h1>
          <p className="text-sm sm:text-lg text-gray-600 dark:text-slate-300 max-w-2xl mx-auto">
            Share Trstprep with friends using your referral code. Check the
            current terms below for available rewards.
          </p>
        </div>

        {/* Stats */}
        {loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading referral stats"
            className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6"
          >
            <span className="sr-only">Loading referral stats...</span>
            {[1, 2, 3, 4].map((item) => (
              <div
                key={item}
                aria-hidden="true"
                className="bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-gray-200/80 dark:border-slate-800 space-y-2.5"
              >
                <div className="w-8 h-8 rounded-lg skeleton-enhanced" />
                <div className="h-7 w-16 rounded skeleton-enhanced" />
                <div className="h-3.5 w-24 rounded skeleton-enhanced" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
            {[
              {
                icon: Users,
                color: "text-indigo-600 dark:text-indigo-400",
                value: stats.totalReferrals,
                label: "Total Referrals",
              },
              {
                icon: Gift,
                color: "text-green-600 dark:text-emerald-400",
                value: `₹${stats.totalEarnings}`,
                label: "Total Earned",
              },
              {
                icon: Trophy,
                color: "text-yellow-600 dark:text-amber-400",
                value: stats.pendingRewards,
                label: "Pending Referrals",
              },
              {
                icon: CheckCircle,
                color: "text-blue-600 dark:text-blue-400",
                value: stats.usedDiscount,
                label: "Successful Referrals",
              },
            ].map((stat, idx) => (
              <div
                key={stat.label}
                style={{ "--card-index": idx }}
                className="card-enter bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-gray-200/80 dark:border-slate-800"
              >
                <stat.icon
                  className={`w-7 h-7 sm:w-8 sm:h-8 ${stat.color} mb-2`}
                  aria-hidden="true"
                />
                <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white font-mono tabular-nums">
                  {stat.value}
                </p>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-slate-400 mt-0.5">
                  {stat.label}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Referral Code Card */}
        <div className="bg-gradient-to-br from-indigo-600 to-indigo-800 rounded-2xl p-5 sm:p-6 text-white mb-6 shadow-md">
          <h2 className="text-lg sm:text-xl font-semibold mb-4">
            Your Referral Code
          </h2>
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 sm:gap-4">
            <div className="w-full sm:flex-1 bg-white/15 dark:bg-white/10 border border-white/20 rounded-xl px-4 sm:px-5 py-3.5 text-center sm:text-left min-h-[56px] flex items-center justify-center sm:justify-start">
              {loading ? (
                <div
                  role="status"
                  aria-busy="true"
                  aria-label="Loading referral code"
                  className="h-7 w-44 max-w-full rounded-lg skeleton-enhanced opacity-45"
                >
                  <span className="sr-only">Loading referral code...</span>
                </div>
              ) : (
                <p className="text-xl sm:text-2xl font-bold tracking-wider font-mono tabular-nums break-all">
                  {referralCode || "Unavailable"}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={handleCopy}
              disabled={loading || !referralCode}
              className="w-full sm:w-auto min-h-[44px] flex items-center justify-center gap-2 bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-300 px-5 py-3 rounded-xl font-semibold hover:bg-indigo-50 dark:hover:bg-slate-800 transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white shrink-0"
            >
              {copied ? (
                <CheckCircle className="w-5 h-5" aria-hidden="true" />
              ) : (
                <Copy className="w-5 h-5" aria-hidden="true" />
              )}
              <span>{copied ? "Copied!" : "Copy Code"}</span>
            </button>
          </div>

          <div className="mt-5">
            <p className="text-indigo-100 text-sm mb-3">Share via:</p>
            <div className="flex flex-wrap gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => handleShare("whatsapp")}
                disabled={loading || !referralCode}
                className="min-h-[44px] flex items-center gap-2 bg-green-600 hover:bg-green-700 px-4 py-2.5 rounded-xl font-medium text-sm transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <MessageCircle
                  className="w-4 h-4 sm:w-5 sm:h-5"
                  aria-hidden="true"
                />{" "}
                WhatsApp
              </button>
              <button
                type="button"
                onClick={() => handleShare("mail")}
                disabled={loading || !referralCode}
                className="min-h-[44px] flex items-center gap-2 bg-slate-800 hover:bg-slate-900 px-4 py-2.5 rounded-xl font-medium text-sm transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Mail className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />{" "}
                Email
              </button>
              <button
                type="button"
                onClick={() => handleShare("twitter")}
                disabled={loading || !referralCode}
                className="min-h-[44px] flex items-center gap-2 bg-sky-600 hover:bg-sky-700 px-4 py-2.5 rounded-xl font-medium text-sm transition motion-reduce:transition-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <Share2 className="w-4 h-4 sm:w-5 sm:h-5" aria-hidden="true" />{" "}
                Twitter
              </button>
            </div>
          </div>
        </div>

        {/* How It Works */}
        <div className="bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 mb-6 shadow-sm">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-5">
            How It Works
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 sm:gap-6">
            {[
              {
                step: "1",
                title: "Share Your Code",
                desc: "Share your unique referral code with friends via WhatsApp, Email, or Social Media",
              },
              {
                step: "2",
                title: "Friend Signs Up",
                desc: "Your friend signs up using your referral code during signup",
              },
              {
                step: "3",
                title: "Check Rewards",
                desc: "Any rewards depend on the configured terms and qualifying referrals.",
              },
            ].map((item, idx) => (
              <div
                key={item.step}
                style={{ "--card-index": idx }}
                className="card-enter text-center"
              >
                <div className="w-11 h-11 sm:w-12 sm:h-12 bg-indigo-100 dark:bg-indigo-950/60 rounded-full flex items-center justify-center mx-auto mb-3 border border-indigo-200/60 dark:border-indigo-800/60">
                  <span className="text-lg sm:text-xl font-bold text-indigo-600 dark:text-indigo-300 font-mono tabular-nums">
                    {item.step}
                  </span>
                </div>
                <h3 className="font-semibold text-gray-900 dark:text-white mb-1.5">
                  {item.title}
                </h3>
                <p className="text-gray-600 dark:text-slate-400 text-sm leading-relaxed">
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Rewards Tiers */}
        <div className="bg-white dark:bg-slate-900 border border-gray-200/80 dark:border-slate-800 rounded-2xl p-5 sm:p-6 shadow-sm">
          <h2 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-5">
            Reward Tiers
          </h2>
          {isPending || isError || rewards.length === 0 ? (
            <p
              className="text-sm text-gray-600 dark:text-slate-400"
              role="status"
            >
              {isPending
                ? "Loading referral terms…"
                : isError
                  ? "Referral terms could not be loaded."
                  : "No referral rewards are currently listed."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-slate-800">
                    <th className="text-left py-3 px-3 sm:px-4 text-xs sm:text-sm font-medium text-gray-500 dark:text-slate-400">
                      Referrals
                    </th>
                    <th className="text-left py-3 px-3 sm:px-4 text-xs sm:text-sm font-medium text-gray-500 dark:text-slate-400">
                      Friend&apos;s Discount
                    </th>
                    <th className="text-left py-3 px-3 sm:px-4 text-xs sm:text-sm font-medium text-gray-500 dark:text-slate-400">
                      Your Bonus
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-slate-800">
                  {rewards.map((tier, idx) => (
                    <tr
                      key={idx}
                      className="hover:bg-gray-50 dark:hover:bg-slate-800/60 transition-colors"
                    >
                      <td className="py-3 px-3 sm:px-4 font-medium text-sm text-gray-900 dark:text-white tabular-nums">
                        {tier.referrals}{" "}
                        {tier.referrals === 1 ? "Friend" : "Friends"}
                      </td>
                      <td className="py-3 px-3 sm:px-4">
                        <span className="inline-block bg-green-100 dark:bg-emerald-950/60 text-green-700 dark:text-emerald-300 px-3 py-1 rounded-full text-xs sm:text-sm font-medium font-mono tabular-nums whitespace-nowrap">
                          {tier.discount} Off
                        </span>
                      </td>
                      <td className="py-3 px-3 sm:px-4 font-bold text-sm text-indigo-600 dark:text-indigo-400 font-mono tabular-nums whitespace-nowrap">
                        {tier.bonus}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
