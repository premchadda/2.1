import { useState, useEffect, useCallback, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import {
  Link,
  useNavigate,
  useLocation,
  Navigate,
  useSearchParams,
} from "react-router-dom";
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  Info,
  X,
  ShieldCheck,
  KeyRound,
  ArrowLeft,
  MonitorSmartphone,
  LogOut,
  Globe,
  Monitor,
  Smartphone as SmartphoneIcon,
  Laptop,
  Tablet,
  ShieldAlert,
} from "lucide-react";
import toast from "react-hot-toast";
import { formatRelativeTime, getDeviceType } from "@trstprep/shared-config";
import { useAuth } from "../../shared/providers/AuthContext";
import AnimatedHero from "../../shared/components/common/AnimatedHero";
import { Logo } from "../../shared/components";
import { getPublicStats } from "../../shared/lib/dataService";

const DEVICE_ICON_MAP = {
  mobile: SmartphoneIcon,
  tablet: Tablet,
  laptop: Laptop,
  desktop: Monitor,
};

const getDeviceIcon = (deviceType, os = "") =>
  DEVICE_ICON_MAP[getDeviceType(deviceType, os)] || Monitor;

function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const {
    user,
    login,
    verify2FA,
    revokeOtherSessions,
    loading,
    hasSessionHint,
    authResolved,
    error,
  } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [formError, setFormError] = useState("");
  const [platformStats, setPlatformStats] = useState({
    activeLearners: 0,
    tests: 0,
    mockTests: 0,
    questions: 0,
    satisfaction: null,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Active Session Conflict state
  const [showSessionConflict, setShowSessionConflict] = useState(false);
  const [conflictSessions, setConflictSessions] = useState([]);
  const [revoking, setRevoking] = useState(false);

  // 2FA state
  const [twoFAStep, setTwoFAStep] = useState(false);
  const [tempToken, setTempToken] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const formRenderedAt = useRef(Date.now());

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const stats = await getPublicStats();
        if (stats) {
          setPlatformStats({
            activeLearners: stats.activeLearners || 0,
            tests: stats.tests || 0,
            mockTests: stats.mockTests || 0,
            questions: stats.questions || 0,
            satisfaction: stats.satisfaction ?? null,
          });
        }
      } catch (error) {
        logger.error("Failed to fetch stats:", error?.message ?? error);
      }
    };
    fetchStats();
  }, []);

  const handleClose = useCallback(() => {
    if (isSubmitting || loading) return;
    const bgLoc = location.state?.backgroundLocation;
    if (bgLoc?.pathname) {
      navigate(`${bgLoc.pathname}${bgLoc.search || ""}`, { replace: true });
    } else {
      navigate("/", { replace: true });
    }
  }, [isSubmitting, loading, location, navigate]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !isSubmitting && !loading) handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [handleClose, isSubmitting, loading]);

  let from = "/dashboard";
  const redirectParam = searchParams.get("redirect");
  if (
    typeof location.state?.from === "string" &&
    location.state.from !== "/" &&
    location.state.from !== "/login"
  ) {
    from = location.state.from;
  } else if (
    location.state?.from?.pathname &&
    location.state.from.pathname !== "/" &&
    location.state.from.pathname !== "/login"
  ) {
    from = `${location.state.from.pathname}${location.state.from.search || ""}`;
  }
  if (
    from === "/dashboard" &&
    redirectParam &&
    redirectParam.startsWith("/") &&
    !redirectParam.startsWith("//") &&
    !redirectParam.startsWith("/\\")
  ) {
    from = redirectParam;
  }

  // Move focus into the modal on open and restore it to the trigger on close.
  const dialogRef = useRef(null);
  useEffect(() => {
    const prevFocused = document.activeElement;
    const node = dialogRef.current;
    if (node) {
      const focusable = node.querySelector(
        'input:not([type="hidden"]), button, [href], select, textarea, [tabindex]:not([tabindex="-1"])',
      );
      (focusable || node).focus();
    }
    return () => {
      if (prevFocused && typeof prevFocused.focus === "function")
        prevFocused.focus();
    };
  }, []);

  // Keep Tab inside the modal. Without this, Tab walks straight out into the
  // background <Home /> page that sits underneath the overlay.
  const handleDialogKeyDown = (e) => {
    if (e.key !== "Tab") return;
    const node = dialogRef.current;
    if (!node) return;
    const focusable = Array.from(
      node.querySelectorAll(
        'input:not([type="hidden"]):not([disabled]), button:not([disabled]), a[href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetWidth > 0 || el.offsetHeight > 0);
    if (focusable.length === 0) {
      e.preventDefault();
      node.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (e.shiftKey) {
      if (active === first || !node.contains(active)) {
        e.preventDefault();
        last.focus();
      }
    } else if (active === last || !node.contains(active)) {
      e.preventDefault();
      first.focus();
    }
  };

  // If the user is already authenticated — validated, cached, or merely hinted
  // by a persisted session marker — send them to the protected route on the
  // first paint: no auth-form flash and no waiting for /api/auth/me.
  if (
    (user || (hasSessionHint && authResolved)) &&
    !isSubmitting &&
    !showSessionConflict
  ) {
    return <Navigate to={from} replace state={{}} />;
  }

  // A visitor with no session evidence has nothing to wait for, so the form
  // renders immediately (this used to block behind a full-screen loader until a
  // guaranteed-401 /api/auth/me round-trip had finished).

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || loading) return;
    setFormError("");

    if (!email || !password) {
      setFormError("Please fill in all fields");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await login(email, password, rememberMe, {
        _hp_website_trap: honeypot,
        _form_rendered_at: formRenderedAt.current,
      });

      if (result?.success) {
        if (result.previousSession) {
          setConflictSessions(result.otherSessions || []);
          setShowSessionConflict(true);
        } else {
          // Modal stays visible until navigation to dashboard/from target occurs
          navigate(from, { replace: true, state: {} });
        }
      } else if (result?.requires2FA) {
        // Backend validated credentials but user has 2FA enabled
        setTempToken(result.tempToken);
        setTwoFAStep(true);
        setTotpCode("");
        setFormError("");
      } else {
        setFormError(result?.error || "Invalid email or password");
      }
    } catch (err) {
      setFormError(
        err?.message ||
          "Login failed. Please check your connection and try again.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handle2FASubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || loading) return;
    setFormError("");

    if (!totpCode) {
      setFormError(
        useBackupCode
          ? "Please enter a backup code"
          : "Please enter your 6-digit code",
      );
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await verify2FA(
        tempToken,
        totpCode,
        useBackupCode,
        rememberMe,
      );

      if (result?.success) {
        navigate(from, { replace: true, state: {} });
      } else {
        setFormError(result?.error || "Invalid verification code");
      }
    } catch (err) {
      setFormError(err?.message || "Verification failed");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleBackToLogin = () => {
    setTwoFAStep(false);
    setTempToken("");
    setTotpCode("");
    setUseBackupCode(false);
    setFormError("");
  };

  // Auto-submit TOTP code when 6 digits are entered
  const handleTotpChange = (value) => {
    // Strip non-alphanumeric chars for backup codes, non-digit for TOTP
    const cleaned = useBackupCode
      ? value.replace(/[^A-Za-z0-9]/g, "").toUpperCase()
      : value.replace(/\D/g, "").slice(0, 6);
    setTotpCode(cleaned);
  };

  if (showSessionConflict) {
    return createPortal(
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-conflict-title"
        className="fixed inset-0 z-[999999] flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-fade-in"
      >
        {/* Modal Container */}
        <div
          ref={dialogRef}
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          className="relative w-full max-w-md bg-white dark:bg-gray-900 rounded-2xl sm:rounded-3xl shadow-2xl border border-amber-500/20 dark:border-amber-500/30 overflow-hidden animate-scale-in z-10"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Top Security Ambient Gradient Bar */}
          <div className="h-1.5 w-full bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500" />

          <div className="p-5 sm:p-7">
            {/* Header Icon + Badge */}
            <div className="flex flex-col items-center text-center mb-5">
              <div className="relative mb-3">
                <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 flex items-center justify-center shadow-inner">
                  <MonitorSmartphone className="w-7 h-7 sm:w-8 sm:h-8 text-amber-600 dark:text-amber-400" />
                </div>
                <span className="absolute -top-1 -right-1 flex h-4 w-4">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-4 w-4 bg-amber-500 border-2 border-white dark:border-gray-900"></span>
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 mb-1.5">
                <ShieldAlert className="w-3.5 h-3.5" />
                Active Device Conflict
              </div>

              <h2
                id="session-conflict-title"
                className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white tracking-tight"
              >
                Another Session is Active
              </h2>
              <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-400 mt-1 max-w-xs">
                Your account is currently signed in on{" "}
                {conflictSessions.length > 0
                  ? `${conflictSessions.length} other ${conflictSessions.length === 1 ? "device" : "devices"}`
                  : "another device"}
                .
              </p>
            </div>

            {/* Sessions List */}
            {conflictSessions.length > 0 && (
              <div className="mb-5">
                <div className="flex items-center justify-between text-xs font-medium text-gray-500 dark:text-gray-400 mb-2 px-1">
                  <span>Active Device(s)</span>
                  <span className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Live
                  </span>
                </div>

                <div className="space-y-2.5 max-h-44 sm:max-h-52 overflow-y-auto pr-1">
                  {conflictSessions.slice(0, 4).map((session, idx) => {
                    const locationStr = [session.city, session.country]
                      .filter(Boolean)
                      .join(", ");
                    const deviceLabel =
                      session.deviceType || session.device_type || "desktop";
                    const DeviceIcon = getDeviceIcon(deviceLabel, session.os);
                    const relativeTime = formatRelativeTime(
                      session.lastActive || session.last_active,
                    );

                    return (
                      <div
                        key={session.id || session.session_id || idx}
                        className="group relative flex items-center gap-3 p-2.5 sm:p-3 bg-gray-50/90 dark:bg-gray-800/70 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl border border-gray-100 dark:border-gray-700/60 transition-all duration-200"
                      >
                        <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-gradient-to-br from-indigo-50 to-indigo-100 dark:from-indigo-950/60 dark:to-purple-950/60 border border-indigo-200/50 dark:border-indigo-800/40 flex items-center justify-center shrink-0 shadow-sm">
                          <DeviceIcon className="w-4 h-4 sm:w-5 sm:h-5 text-indigo-600 dark:text-indigo-400" />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-xs sm:text-sm font-semibold text-gray-900 dark:text-gray-100 truncate">
                              {session.browser || "Browser"} on{" "}
                              {session.os || "Device"}
                            </p>
                            <span className="text-[10px] text-gray-400 dark:text-gray-500 whitespace-nowrap shrink-0">
                              {relativeTime}
                            </span>
                          </div>

                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                            {locationStr ? (
                              <span
                                className="flex items-center gap-1 truncate"
                                title={locationStr}
                              >
                                <Globe className="w-3 h-3 shrink-0 text-gray-400" />
                                <span className="truncate">{locationStr}</span>
                              </span>
                            ) : (
                              <span className="text-gray-400">
                                Unknown location
                              </span>
                            )}
                            {(session.ipAddress || session.ip) && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-gray-200/60 dark:bg-gray-700/60 text-gray-600 dark:text-gray-300 font-mono shrink-0">
                                {session.ipAddress || session.ip}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Action Buttons (Left & Right across all screen sizes) */}
            <div className="grid grid-cols-2 gap-2 sm:gap-3">
              <button
                type="button"
                onClick={async () => {
                  setRevoking(true);
                  try {
                    const res = await revokeOtherSessions();
                    if (res?.success) {
                      toast.success("Other sessions logged out successfully");
                    } else {
                      toast.error(
                        res?.error || "Failed to logout other sessions",
                      );
                    }
                  } catch (err) {
                    logger.error(
                      "Failed to logout other sessions:",
                      err?.message ?? err,
                    );
                    toast.error("Failed to logout other sessions");
                  } finally {
                    setRevoking(false);
                    setShowSessionConflict(false);
                    navigate(from, { replace: true, state: {} });
                  }
                }}
                disabled={revoking}
                className="flex items-center justify-center gap-1.5 py-2.5 px-2.5 sm:px-3 bg-gradient-to-r from-rose-600 via-red-600 to-amber-600 hover:from-rose-700 hover:via-red-700 hover:to-amber-700 text-white text-xs sm:text-xs font-semibold rounded-xl shadow-md hover:shadow-lg transition-all duration-200 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed text-center group"
              >
                <LogOut
                  className={`w-3.5 h-3.5 shrink-0 transition-transform group-hover:-translate-x-0.5 ${revoking ? "animate-spin" : ""}`}
                />
                <span className="leading-tight">
                  {revoking
                    ? "Logging out..."
                    : "Logout Other Devices & Continue"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowSessionConflict(false);
                  navigate(from, { replace: true, state: {} });
                }}
                disabled={revoking}
                className="flex items-center justify-center gap-1.5 py-2.5 px-2.5 sm:px-3 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-300 text-xs sm:text-xs font-medium rounded-xl transition-all duration-200 cursor-pointer text-center group"
              >
                <span className="leading-tight">
                  Keep Active &amp; Continue
                </span>
                <ArrowRight className="w-3.5 h-3.5 shrink-0 text-gray-400 group-hover:translate-x-0.5 transition-transform" />
              </button>
            </div>

            <p className="text-[11px] text-center text-gray-400 dark:text-gray-500 mt-3.5">
              Logging out other devices secures your test attempts &amp; active
              progress.
            </p>
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
      onClick={handleClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Login"
        tabIndex={-1}
        onKeyDown={handleDialogKeyDown}
        className="relative w-[min(100%,28rem)] lg:w-[min(100%,60rem)] max-h-[92vh] max-h-[92dvh] overflow-hidden bg-white dark:bg-gray-800 rounded-3xl shadow-2xl animate-scale-in flex flex-col lg:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          type="button"
          onClick={handleClose}
          disabled={isSubmitting || loading}
          aria-label="Close login"
          className="absolute top-4 right-4 z-50 w-9 h-9 flex items-center justify-center rounded-full bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>

        {/* Left Side - Form */}
        <div className="flex-1 flex justify-center p-5 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-sm py-1">
            {/* Logo */}
            <div className="mb-4 sm:mb-5">
              <Logo />
            </div>

            {/* ── 2FA CODE ENTRY STEP ─────────────────────────── */}
            {twoFAStep ? (
              <>
                {/* Heading */}
                <div className="text-center mb-4 sm:mb-5">
                  <div className="w-14 h-14 mx-auto mb-3 rounded-2xl bg-gradient-to-br from-brand-start/10 to-brand-end/10 flex items-center justify-center">
                    <ShieldCheck className="w-7 h-7 text-brand-start" />
                  </div>
                  <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-1">
                    Two-Factor Authentication
                  </h1>
                  <p className="text-gray-500 dark:text-gray-400 text-sm">
                    {useBackupCode
                      ? "Enter one of your backup codes"
                      : "Enter the 6-digit code from your authenticator app"}
                  </p>
                </div>

                {/* Error Message */}
                {(formError || error) && (
                  <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg flex items-start gap-2 text-red-700 dark:text-red-300">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <p className="text-xs">{formError || error}</p>
                  </div>
                )}

                <form onSubmit={handle2FASubmit} className="space-y-3">
                  {/* TOTP / Backup Code Input */}
                  <div>
                    <label
                      htmlFor="login-totp"
                      className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      {useBackupCode ? "Backup Code" : "Verification Code"}
                    </label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                      <input
                        aria-label={
                          useBackupCode ? "Backup Code" : "Verification Code"
                        }
                        id="login-totp"
                        type="text"
                        inputMode={useBackupCode ? "text" : "numeric"}
                        autoComplete="one-time-code"
                        autoFocus
                        value={totpCode}
                        onChange={(e) => handleTotpChange(e.target.value)}
                        placeholder={useBackupCode ? "e.g. ABCD1234" : "000000"}
                        maxLength={useBackupCode ? 12 : 6}
                        className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all tracking-[0.3em] text-center font-mono text-lg dark:text-gray-200 dark:placeholder:text-gray-500"
                      />
                    </div>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={
                      isSubmitting ||
                      loading ||
                      (!useBackupCode && totpCode.length !== 6)
                    }
                    className="w-full py-2.5 text-sm bg-gradient-to-r from-brand-start to-brand-end text-white font-semibold rounded-lg hover:shadow-glow transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isSubmitting || loading ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Verifying...
                      </>
                    ) : (
                      <>
                        <ShieldCheck className="w-4 h-4" />
                        Verify & Sign In
                      </>
                    )}
                  </button>
                </form>

                {/* Toggle backup code / TOTP */}
                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setUseBackupCode(!useBackupCode);
                      setTotpCode("");
                      setFormError("");
                    }}
                    className="text-xs text-brand-start font-medium hover:underline"
                  >
                    {useBackupCode
                      ? "Use authenticator app instead"
                      : "Use a backup code instead"}
                  </button>
                </div>

                {/* Back button */}
                <button
                  type="button"
                  onClick={handleBackToLogin}
                  className="mt-3 w-full py-2 text-sm text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white font-medium rounded-lg border border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 transition-all flex items-center justify-center gap-2"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to Login
                </button>
              </>
            ) : (
              <>
                {/* ── STANDARD LOGIN FORM ─────────────────────────── */}

                {/* Heading */}
                <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-1">
                  Welcome Back!
                </h1>
                <p className="text-gray-500 dark:text-gray-400 text-sm mb-4 sm:mb-5">
                  Sign in to continue your exam preparation journey
                </p>

                {/* Info Message (e.g. after password change / account action) */}
                {location.state?.message && (
                  <div className="mb-4 p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-lg flex items-start gap-2 text-blue-700 dark:text-blue-300">
                    <Info className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <p className="text-xs">{location.state.message}</p>
                  </div>
                )}

                {/* Error Message */}
                {(formError || error) && (
                  <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg flex items-start gap-2 text-red-700 dark:text-red-300">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                    <p className="text-xs">{formError || error}</p>
                  </div>
                )}

                {/* Form */}
                <form onSubmit={handleSubmit} className="space-y-3">
                  {/* Invisible Bot Honeypot Trap */}
                  <input
                    aria-label="Do not fill this field"
                    type="text"
                    name="_hp_website_trap"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                    tabIndex={-1}
                    autoComplete="off"
                    aria-hidden="true"
                    style={{
                      position: "absolute",
                      opacity: 0,
                      pointerEvents: "none",
                      left: "-9999px",
                      height: 0,
                      width: 0,
                    }}
                  />
                  {/* Email */}
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                      <input
                        aria-label="Email Address"
                        id="login-email"
                        type="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all dark:text-gray-200 dark:placeholder:text-gray-500"
                      />
                    </div>
                  </div>

                  {/* Password */}
                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 dark:text-gray-500" />
                      <input
                        aria-label="Password"
                        id="login-password"
                        type={showPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        className="w-full pl-9 pr-9 py-2 text-sm bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all dark:text-gray-200 dark:placeholder:text-gray-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword(!showPassword)}
                        aria-label={
                          showPassword ? "Hide password" : "Show password"
                        }
                        aria-pressed={showPassword}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Remember Me & Forgot Password */}
                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-3.5 h-3.5 rounded border-gray-300 dark:border-gray-600 text-brand-start focus:ring-brand-start"
                      />
                      <span className="text-xs text-gray-600 dark:text-gray-300">
                        Remember me
                      </span>
                    </label>
                    <Link
                      to="/forgot-password"
                      className="text-xs text-brand-start font-medium hover:underline"
                    >
                      Forgot Password?
                    </Link>
                  </div>

                  {/* Submit Button */}
                  <button
                    type="submit"
                    disabled={isSubmitting || loading}
                    className="w-full py-2.5 text-sm bg-gradient-to-r from-brand-start to-brand-end text-white font-semibold rounded-lg hover:shadow-glow transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isSubmitting || loading ? (
                      <>
                        <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Signing in...
                      </>
                    ) : (
                      <>
                        Sign In
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </form>

                {/* Sign Up Link */}
                <p className="mt-4 text-center text-xs text-gray-500 dark:text-gray-400">
                  Don't have an account?{" "}
                  <Link
                    to="/signup"
                    className="text-brand-start font-semibold hover:underline"
                  >
                    Sign Up
                  </Link>
                </p>
              </>
            )}
          </div>
        </div>

        {/* Right Side - Animated Hero (Desktop only) */}
        <AnimatedHero
          pageType="login"
          className="hidden lg:flex flex-1 items-center justify-center !rounded-none"
        >
          <div className="max-w-lg text-center p-8">
            <div className="text-8xl mb-8 animate-float">📚</div>
            <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-white mb-4 animate-slide-up">
              Start Your Preparation Journey
            </h2>
            <p
              className="text-white/80 text-lg animate-slide-up"
              style={{ animationDelay: "0.1s" }}
            >
              Access {platformStats.mockTests.toLocaleString()} mock tests,
              previous year papers, and live tests for SSC, Railway, and Banking
              exams.
            </p>
            <div
              className="mt-8 flex justify-center gap-6 animate-slide-up"
              style={{ animationDelay: "0.2s" }}
            >
              <div className="text-center">
                <div className="text-xl sm:text-2xl lg:text-3xl font-bold text-white tabular-nums">
                  {platformStats.activeLearners.toLocaleString()}
                </div>
                <div className="text-white/70 text-sm">Students</div>
              </div>
              <div className="text-center">
                <div className="text-xl sm:text-2xl lg:text-3xl font-bold text-white tabular-nums">
                  {(
                    platformStats.tests || platformStats.mockTests
                  ).toLocaleString()}
                </div>
                <div className="text-white/70 text-sm">Tests</div>
              </div>
              <div className="text-center">
                {platformStats.satisfaction != null ? (
                  <>
                    <div className="text-xl sm:text-2xl lg:text-3xl font-bold text-white tabular-nums">
                      {`${Number(platformStats.satisfaction).toFixed(1)}⭐`}
                    </div>
                    <div className="text-white/70 text-sm">Rating</div>
                  </>
                ) : (
                  <>
                    <div className="text-xl sm:text-2xl lg:text-3xl font-bold text-white tabular-nums">
                      {platformStats.questions > 0
                        ? platformStats.questions.toLocaleString()
                        : "—"}
                    </div>
                    <div className="text-white/70 text-sm">
                      {platformStats.questions > 0 ? "Questions" : "Rating"}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </AnimatedHero>
      </div>
    </div>,
    document.body,
  );
}

export default Login;
