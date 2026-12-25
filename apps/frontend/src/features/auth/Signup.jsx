import { useState, useEffect, useRef } from "react";
import { logger } from "@trstprep/shared-config";
import { createPortal } from "react-dom";
import { Link, useNavigate, useLocation, Navigate } from "react-router-dom";
import {
  User,
  Mail,
  Lock,
  Phone,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  CheckCircle,
  X,
} from "lucide-react";
import { useAuth } from "../../shared/providers/AuthContext";
import AnimatedHero from "../../shared/components/common/AnimatedHero";
import { Logo } from "../../shared/components";
import { getPublicStats } from "../../shared/lib/dataService";
import { usePublicSettings } from "../../shared/hooks/usePublicSettings";

function Signup() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, signup, loading, hasSessionHint, authResolved, error } =
    useAuth();
  const { isFeatureEnabled } = usePublicSettings();
  const registrationEnabled = isFeatureEnabled("userRegistration");

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [formError, setFormError] = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [platformStats, setPlatformStats] = useState({
    activeLearners: 0,
    mockTests: 0,
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [honeypot, setHoneypot] = useState("");
  const formRenderedAt = useRef(Date.now());

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const stats = await getPublicStats();
        if (stats) {
          setPlatformStats({
            activeLearners: Number(stats.activeLearners) || 0,
            mockTests: Number(stats.mockTests) || 0,
          });
        }
      } catch (error) {
        logger.error("Failed to fetch stats:", error?.message ?? error);
      }
    };
    fetchStats();
  }, []);

  const handleClose = () => {
    if (isSubmitting || loading) return;
    const bgLoc = location.state?.backgroundLocation;
    if (bgLoc?.pathname) {
      navigate(`${bgLoc.pathname}${bgLoc.search || ""}`, { replace: true });
    } else {
      navigate("/", { replace: true });
    }
  };

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !isSubmitting && !loading) handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isSubmitting, loading]);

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

  // AC1 + AC3: If the user is already authenticated — validated, cached, or
  // merely hinted by a persisted session marker — send them to the dashboard on
  // the first paint, with no form flash and no wait for /api/auth/me.
  //   1) They just signed up successfully in this tab
  //   2) They hard-refreshed while authenticated (AuthProvider rehydrated `user`)
  //   3) They typed /signup while a session existed in httpOnly cookies only
  if ((user || (hasSessionHint && authResolved)) && !isSubmitting) {
    return <Navigate to="/dashboard" replace state={{}} />;
  }

  // A visitor with no session evidence has nothing to wait for: render the form
  // immediately instead of blocking on a guaranteed-401 /api/auth/me round-trip.

  // Password strength checker
  const getPasswordStrength = () => {
    if (!password) return { level: 0, text: "", color: "" };

    let strength = 0;
    if (password.length >= 8) strength++;
    if (/[a-z]/.test(password) && /[A-Z]/.test(password)) strength++;
    if (/\d/.test(password)) strength++;
    if (/[^a-zA-Z0-9]/.test(password)) strength++;

    const levels = [
      { level: 0, text: "", color: "" },
      { level: 1, text: "Weak", color: "bg-red-500" },
      { level: 2, text: "Fair", color: "bg-amber-500" },
      { level: 3, text: "Good", color: "bg-blue-500" },
      { level: 4, text: "Strong", color: "bg-green-500" },
    ];
    return levels[strength];
  };

  const passwordStrength = getPasswordStrength();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmitting || loading) return;
    setFormError("");

    // Validation
    if (!name || !email || !password || !confirmPassword) {
      setFormError("Please fill in all required fields");
      return;
    }

    // Basic email format validation; any provider is allowed (gmail, yahoo, outlook, college mail, etc.)
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      setFormError("Please enter a valid email address");
      return;
    }

    if (password !== confirmPassword) {
      setFormError("Passwords do not match");
      return;
    }

    if (password.length < 8) {
      setFormError("Password must be at least 8 characters");
      return;
    }

    if (mobile && !/^[0-9]{10,15}$/.test(mobile.replace(/[+\s-]/g, ""))) {
      setFormError("Please enter a valid 10-digit mobile number");
      return;
    }

    if (!agreedToTerms) {
      setFormError("Please agree to the Terms of Service");
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await signup(name, email, password, mobile, {
        _hp_website_trap: honeypot,
        _form_rendered_at: formRenderedAt.current,
      });

      if (result?.registrationAccepted) {
        navigate("/login", {
          replace: true,
          state: { message: result.message },
        });
      } else if (result?.success) {
        if (result.requiresVerification) {
          const targetEmail = result.email || email;
          navigate(
            `/verify-email?mode=pending&email=${encodeURIComponent(targetEmail)}`,
            { replace: true, state: {} },
          );
        } else {
          navigate("/dashboard", { replace: true, state: {} });
        }
      } else {
        setFormError(result?.error || "Registration failed");
      }
    } catch (err) {
      setFormError(err?.message || "Registration failed. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!registrationEnabled) {
    return createPortal(
      <div
        className="fixed inset-0 z-[99999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
        onClick={handleClose}
      >
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-label="Registration Unavailable"
          tabIndex={-1}
          onKeyDown={handleDialogKeyDown}
          className="relative w-full max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-2xl p-8 text-center animate-scale-in"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-16 h-16 bg-amber-50 dark:bg-amber-900/30 rounded-2xl flex items-center justify-center mx-auto mb-4">
            <AlertCircle className="w-8 h-8 text-amber-500" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white mb-2">
            Registration Unavailable
          </h2>
          <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">
            New account registration is temporarily disabled. Please check back
            later.
          </p>
          <button
            onClick={handleClose}
            className="w-full py-3 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded-xl font-bold text-sm hover:bg-gray-200 dark:hover:bg-gray-600 transition"
          >
            Close
          </button>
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
        aria-label="Sign up"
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
          aria-label="Close signup"
          className="absolute top-4 right-4 z-50 w-9 h-9 flex items-center justify-center rounded-full bg-gray-100 hover:bg-gray-200 dark:bg-gray-700 dark:hover:bg-gray-600 text-gray-600 dark:text-gray-300 shadow-sm transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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

            {/* Heading */}
            <h1 className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mb-1">
              Create Account
            </h1>
            <p className="text-gray-500 dark:text-gray-400 text-sm mb-4 sm:mb-5">
              Start your free trial today. No credit card required.
            </p>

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
              {/* Name */}
              <div>
                <label
                  htmlFor="signup-name"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Full Name *
                </label>
                <div className="relative">
                  <User className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    aria-label="Full Name"
                    id="signup-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all"
                  />
                </div>
              </div>

              {/* Email */}
              <div>
                <label
                  htmlFor="signup-email"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Email Address *
                </label>
                <div className="relative">
                  <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    aria-label="Email Address"
                    id="signup-email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all"
                  />
                </div>
              </div>

              {/* Mobile (Optional) */}
              <div>
                <label
                  htmlFor="signup-mobile"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Mobile Number{" "}
                  <span className="text-gray-400">(Optional)</span>
                </label>
                <div className="relative">
                  <Phone className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    aria-label="Mobile Number"
                    id="signup-mobile"
                    type="tel"
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="+91 98765 43210"
                    pattern="[+0-9 ]{10,15}"
                    title="Enter a valid 10-digit mobile number"
                    className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label
                  htmlFor="signup-password"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Password *
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    aria-label="Password"
                    id="signup-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Min. 8 characters"
                    className="w-full pl-9 pr-9 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white border border-gray-200 dark:border-gray-600 rounded-lg focus:border-brand-start focus:ring-0 outline-none transition-all"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    aria-pressed={showPassword}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {/* Password Strength */}
                {password && (
                  <div className="mt-1.5">
                    <div className="flex gap-1 mb-0.5">
                      {[1, 2, 3, 4].map((i) => (
                        <div
                          key={i}
                          className={`h-1 flex-1 rounded-full ${
                            i <= passwordStrength.level
                              ? passwordStrength.color
                              : "bg-gray-200 dark:bg-gray-700"
                          }`}
                        />
                      ))}
                    </div>
                    <p
                      className={`text-xs ${passwordStrength.color.replace("bg-", "text-")}`}
                    >
                      {passwordStrength.text}
                    </p>
                  </div>
                )}
              </div>

              {/* Confirm Password */}
              <div>
                <label
                  htmlFor="signup-confirm-password"
                  className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1"
                >
                  Confirm Password *
                </label>
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    aria-label="Confirm Password"
                    id="signup-confirm-password"
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your password"
                    className={`w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-white border rounded-lg focus:ring-0 outline-none transition-all ${
                      confirmPassword && confirmPassword !== password
                        ? "border-red-300 focus:border-red-500"
                        : "border-gray-200 dark:border-gray-600 focus:border-brand-start"
                    }`}
                  />
                </div>
              </div>

              {/* Terms */}
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={agreedToTerms}
                  onChange={(e) => setAgreedToTerms(e.target.checked)}
                  aria-label="I agree to the Terms of Service and Privacy Policy"
                  className="w-3.5 h-3.5 rounded border-gray-300 dark:border-gray-600 text-brand-start focus:ring-brand-start mt-0.5"
                />
                <span className="text-xs text-gray-600 dark:text-gray-400">
                  I agree to the{" "}
                  <Link
                    to="/terms"
                    className="text-brand-start hover:underline"
                  >
                    Terms of Service
                  </Link>{" "}
                  and{" "}
                  <Link
                    to="/privacy"
                    className="text-brand-start hover:underline"
                  >
                    Privacy Policy
                  </Link>
                </span>
              </label>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={isSubmitting || loading}
                className="w-full py-2.5 text-sm bg-gradient-to-r from-brand-start to-brand-end text-white font-semibold rounded-lg hover:shadow-glow transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {isSubmitting || loading ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Creating account...
                  </>
                ) : (
                  <>
                    Create Free Account
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </form>

            {/* Sign In Link */}
            <p className="mt-4 text-center text-xs text-gray-500 dark:text-gray-400">
              Already have an account?{" "}
              <Link
                to="/login"
                className="text-brand-start font-semibold hover:underline"
              >
                Sign In
              </Link>
            </p>
          </div>
        </div>

        {/* Right Side - Animated Hero (Desktop only) */}
        <AnimatedHero
          pageType="signup"
          className="hidden lg:flex flex-1 items-center justify-center !rounded-none"
        >
          <div className="max-w-lg text-center p-8">
            <div className="text-8xl mb-8 animate-float">🚀</div>
            <h2 className="text-xl sm:text-2xl lg:text-3xl font-bold text-white mb-4 animate-slide-up">
              {platformStats.activeLearners > 0
                ? `Join ${platformStats.activeLearners.toLocaleString()} Students`
                : "Join Students"}
            </h2>
            <p
              className="text-white/80 text-lg mb-8 animate-slide-up"
              style={{ animationDelay: "0.1s" }}
            >
              Create your free account and start preparing for your dream
              government job today.
            </p>

            {/* Benefits */}
            <div
              className="text-left space-y-4 animate-slide-up"
              style={{ animationDelay: "0.2s" }}
            >
              {[
                `${
                  platformStats.mockTests > 0
                    ? `${platformStats.mockTests.toLocaleString()} Free Mock Tests`
                    : "Free Mock Tests"
                }`,
                "Detailed Performance Analysis",
                "All India Ranking",
                "Free Study Materials",
              ].map((benefit, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3 bg-white/10 backdrop-blur-sm px-4 py-3 rounded-xl hover:bg-white/15 transition-colors"
                >
                  <CheckCircle className="w-5 h-5 text-green-300" />
                  <span className="text-white">{benefit}</span>
                </div>
              ))}
            </div>
          </div>
        </AnimatedHero>
      </div>
    </div>,
    document.body,
  );
}

export default Signup;
