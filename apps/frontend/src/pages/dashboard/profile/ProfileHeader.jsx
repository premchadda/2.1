import { useState } from "react";
import {
  Crown,
  Camera,
  Calendar,
  TrendingUp,
  ChevronRight,
} from "lucide-react";
import { handleAvatarError } from "../../../shared/utils/avatarFallback.js";

function ProfileHeader({
  user,
  userStats,
  fileInputRef,
  bannerFileInputRef,
  handlePhotoClick,
  handlePhotoChange,
  handleBannerChange,
  onViewAnalysis,
}) {
  const [failedCoverSrc, setFailedCoverSrc] = useState(null);
  const showCover = user?.banner && user.banner !== failedCoverSrc;
  if (!user) return null;

  return (
    <>
      <input
        aria-label="Upload profile photo"
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoChange}
        className="hidden"
      />
      <input
        aria-label="Upload profile banner"
        ref={bannerFileInputRef}
        type="file"
        accept="image/*"
        onChange={handleBannerChange}
        className="hidden"
      />

      {/* Hero Section */}
      <div className="relative">
        <div className="md:hidden h-40 relative overflow-hidden">
          <div className="absolute inset-0 bg-gradient-to-br from-indigo-600 via-violet-600 to-pink-500">
            {showCover ? (
              <img
                src={user.banner}
                alt="Cover"
                onError={() => setFailedCoverSrc(user.banner)}
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : (
              <>
                <div className="absolute top-0 right-0 w-64 h-64 bg-white/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/4" />
                <div className="absolute bottom-0 left-0 w-48 h-48 bg-purple-400/10 rounded-full blur-2xl translate-y-1/2 -translate-x-1/4" />
              </>
            )}
          </div>
          <div
            className={
              showCover
                ? "absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-black/35"
                : "absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/50"
            }
          />
          <button
            onClick={() => bannerFileInputRef.current?.click()}
            className="absolute top-4 right-4 z-20 flex items-center gap-1.5 px-3 py-2 bg-white/20 hover:bg-white/30 backdrop-blur-xl rounded-xl text-xs font-bold text-white border border-white/30 transition-all shadow-lg hover:scale-105 active:scale-95"
          >
            <Camera className="w-3.5 h-3.5" /> Edit Cover
          </button>
        </div>

        <div className="hidden md:block max-w-5xl mx-auto">
          <div className="h-52 relative overflow-hidden rounded-b-3xl">
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-600 via-violet-600 to-pink-500">
              {showCover ? (
                <img
                  src={user.banner}
                  alt="Cover"
                  onError={() => setFailedCoverSrc(user.banner)}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <>
                  <div className="absolute top-0 right-0 w-96 h-96 bg-white/5 rounded-full blur-3xl -translate-y-1/2 translate-x-1/4" />
                  <div className="absolute bottom-0 left-0 w-72 h-72 bg-purple-400/10 rounded-full blur-2xl translate-y-1/2 -translate-x-1/4" />
                  <div className="absolute top-1/2 left-1/4 w-40 h-40 bg-pink-400/8 rounded-full blur-xl" />
                </>
              )}
            </div>
            <div
              className={
                showCover
                  ? "absolute inset-0 bg-gradient-to-b from-black/15 via-transparent to-black/35"
                  : "absolute inset-0 bg-gradient-to-b from-black/10 via-transparent to-black/50"
              }
            />
            <button
              onClick={() => bannerFileInputRef.current?.click()}
              className="absolute top-5 right-5 z-20 flex items-center gap-2 px-4 py-2.5 bg-white/20 hover:bg-white/30 backdrop-blur-xl rounded-xl text-sm font-bold text-white border border-white/30 transition-all shadow-lg hover:scale-105 active:scale-95"
            >
              <Camera className="w-4 h-4" /> Edit Cover Photo
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-5xl mx-auto px-4 -mt-12 md:-mt-16 relative z-30">
        <div className="grid gap-2.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          {/* Identity stays compact; editable personal details remain in Personal. */}
          <div className="flex items-center gap-3 rounded-2xl bg-slate-900/85 dark:bg-slate-900 border border-white/25 p-3 sm:p-4 shadow-lg">
            <div className="relative shrink-0">
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full p-1 bg-white/20 shadow-md">
                <div className="w-full h-full rounded-full overflow-hidden bg-white dark:bg-gray-800 flex items-center justify-center">
                  {user.avatar ? (
                    <img
                      alt="Profile avatar"
                      loading="lazy"
                      decoding="async"
                      src={user.avatar}
                      className="w-full h-full object-cover"
                      onError={handleAvatarError}
                    />
                  ) : null}
                  <div
                    className={`${user.avatar ? "hidden" : "flex"} w-full h-full items-center justify-center bg-gradient-to-br from-indigo-100 to-purple-100 dark:from-indigo-900 dark:to-purple-900 text-indigo-600 dark:text-indigo-300 text-xl sm:text-2xl font-black`}
                    data-avatar-fallback-display="flex"
                  >
                    {user.name?.[0]?.toUpperCase() || "U"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handlePhotoClick}
                className="absolute -bottom-1 -right-1 p-1.5 sm:p-2 bg-indigo-600 text-white rounded-full shadow-lg border-2 border-white/50 hover:scale-110 active:scale-95 transition-transform"
                aria-label="Upload photo"
              >
                <Camera className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <h1 className="text-lg sm:text-xl font-black text-white tracking-tight break-words min-w-0">
                  {user.name}
                </h1>
                {user.hasProPass && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-amber-500 text-slate-950 text-[10px] font-black rounded-lg shrink-0">
                    <Crown className="w-3 h-3" /> PRO
                  </span>
                )}
              </div>
              {(user.createdAt || user.created_at) && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-200">
                  <Calendar className="w-3 h-3 shrink-0" /> Member since{" "}
                  {new Date(user.createdAt || user.created_at).toLocaleDateString("en-IN", {
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              )}
            </div>
          </div>

          <section aria-labelledby="profile-progress-heading" className="min-w-0 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 p-3 sm:p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
              <h2 id="profile-progress-heading" className="inline-flex items-center gap-1.5 text-sm sm:text-base font-bold text-slate-900 dark:text-white">
                <TrendingUp className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                Your Progress
              </h2>
              {onViewAnalysis && (
                <button
                  type="button"
                  onClick={onViewAnalysis}
                  className="inline-flex items-center gap-0.5 text-xs font-bold text-indigo-700 dark:text-indigo-300 hover:underline"
                >
                  View Analysis <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 sm:gap-2">
              {[
                { label: "Tests", value: userStats.testsAttempted, icon: "📝" },
                { label: "Accuracy", value: `${userStats.avgAccuracy || 0}%`, icon: "🎯" },
                { label: "Rank", value: userStats.rank || "--", icon: "🏆" },
                { label: "Hours", value: `${userStats.timeSpent}h`, icon: "⏱️" },
                { label: "Streak", value: `${userStats.streak}d`, icon: "🔥" },
              ].map(({ label, value, icon }, index) => (
                <div
                  key={label}
                  className={`${index < 3 ? "col-span-2" : "col-span-3"} sm:col-span-1 min-w-0 text-center p-2 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl`}
                >
                  <div aria-hidden="true" className="text-sm mb-0.5">{icon}</div>
                  <div className="text-sm sm:text-base font-black text-slate-900 dark:text-white break-words">{value}</div>
                  <div className="text-[10px] font-semibold text-slate-600 dark:text-slate-400">{label}</div>
                </div>
              ))}
            </div>
            <div className="hidden md:flex items-center gap-3 mt-2">
              <span className="text-[10px] font-semibold text-slate-600 dark:text-slate-400 uppercase tracking-wider">Accuracy</span>
              <div className="flex-1 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden" aria-hidden="true">
                <div
                  className="h-full rounded-full transition-all duration-1000"
                  style={{
                    width: `${userStats.avgAccuracy || 0}%`,
                    background: `linear-gradient(90deg, #34C759, ${userStats.avgAccuracy >= 80 ? "#34C759" : userStats.avgAccuracy >= 60 ? "#FF9500" : "#FF3B30"})`,
                  }}
                />
              </div>
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">{userStats.avgAccuracy || 0}%</span>
            </div>
          </section>
        </div>
      </div>
    </>
  );
}

export default ProfileHeader;
