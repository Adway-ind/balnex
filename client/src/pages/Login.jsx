
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  LoaderCircle,
  AlertTriangle,
  ShieldAlert,
  Clock,
  CheckCircle2,
} from "lucide-react";

import api from "../services/api";
import AuthAside from "../components/AuthAside";
import { BrandMark } from "../components/ui";
import GoogleSignInButton from "../components/GoogleSignInButton";

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState("");
  const [isSuspended, setIsSuspended] = useState(false);
  const [isSecurityLocked, setIsSecurityLocked] = useState(false);

  const [lockUntil, setLockUntil] = useState(null);
  const [remainingSeconds, setRemainingSeconds] = useState(0);

  const [verificationLoading, setVerificationLoading] = useState(false);
  const [verificationRequested, setVerificationRequested] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);

  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // Temporary lock countdown.
  useEffect(() => {
    if (!lockUntil) return;

    const updateCountdown = () => {
      const remaining = Math.max(
        0,
        Math.ceil((lockUntil - Date.now()) / 1000),
      );

      setRemainingSeconds(remaining);
    };

    updateCountdown();

    const interval = setInterval(updateCountdown, 1000);

    return () => clearInterval(interval);
  }, [lockUntil]);

  // Verification email resend cooldown.
  useEffect(() => {
    if (resendSeconds <= 0) return;

    const interval = setInterval(() => {
      setResendSeconds((previous) => Math.max(0, previous - 1));
    }, 1000);

    return () => clearInterval(interval);
  }, [resendSeconds > 0]);

  // Save authenticated user and navigate.
  function completeLogin(token, user) {
    if (!token || !user) {
      throw new Error("The server returned an invalid login response.");
    }

    localStorage.setItem("balnex_token", token);
    localStorage.setItem("balnex_user", JSON.stringify(user));

    navigate(location.state?.from || "/dashboard", {
      replace: true,
    });
  }

  // Existing email/password login.
  async function handleSubmit(event) {
    event.preventDefault();

    setError("");
    setIsSuspended(false);
    setIsSecurityLocked(false);
    setLoading(true);

    try {
      const response = await api.post("/auth/login", {
        email: email.trim().toLowerCase(),
        password,
      });

      const { token, user } = response.data || {};

      completeLogin(token, user);
    } catch (err) {
      const responseData = err.response?.data;

      if (responseData?.code === "BUSINESS_ACCOUNT_SECURITY_LOCKED") {
        setIsSecurityLocked(true);

        setError(
          "Your account has been locked for security reasons. Verify your registered email address to restore access.",
        );
      } else if (
        responseData?.code === "BUSINESS_ACCOUNT_TEMPORARILY_LOCKED"
      ) {
        setError(
          responseData.message || "Your account is temporarily locked.",
        );

        const serverExpiry = responseData.lockedUntil
          ? new Date(responseData.lockedUntil).getTime()
          : Date.now() + 60 * 1000;

        setLockUntil(
          Number.isFinite(serverExpiry) && serverExpiry > Date.now()
            ? serverExpiry
            : Date.now() + 60 * 1000,
        );
      } else if (
        responseData?.code === "BUSINESS_ACCOUNT_SUSPENDED"
      ) {
        setIsSuspended(true);

        setError(
          responseData.hint ||
            "Your business account is currently suspended. Please contact Balnex Support.",
        );
      } else {
        setError(
          responseData?.message ||
            err.message ||
            "Unable to log in. Please try again.",
        );
      }
    } finally {
      setLoading(false);
    }
  }

  // Google login.
  async function handleGoogleCredential(credential) {
    if (
      !credential ||
      loading ||
      googleLoading ||
      isSecurityLocked ||
      remainingSeconds > 0
    ) {
      return;
    }

    setError("");
    setIsSuspended(false);
    setIsSecurityLocked(false);
    setGoogleLoading(true);

    try {
      const response = await api.post("/auth/google", {
        credential,
      });

      const { token, user } = response.data || {};

      completeLogin(token, user);
    } catch (err) {
      const responseData = err.response?.data;

      if (responseData?.code === "BUSINESS_ACCOUNT_SECURITY_LOCKED") {
        setIsSecurityLocked(true);

        setError(
          "Your account has been locked for security reasons. Verify your registered email address to restore access.",
        );
      } else if (
        responseData?.code === "BUSINESS_ACCOUNT_TEMPORARILY_LOCKED"
      ) {
        setError(
          responseData.message || "Your account is temporarily locked.",
        );

        const serverExpiry = responseData.lockedUntil
          ? new Date(responseData.lockedUntil).getTime()
          : Date.now() + 60 * 1000;

        setLockUntil(
          Number.isFinite(serverExpiry) && serverExpiry > Date.now()
            ? serverExpiry
            : Date.now() + 60 * 1000,
        );
      } else if (
        responseData?.code === "BUSINESS_ACCOUNT_SUSPENDED"
      ) {
        setIsSuspended(true);

        setError(
          responseData.hint ||
            "Your business account is currently suspended. Please contact Balnex Support.",
        );
      } else if (
        responseData?.code === "GOOGLE_ACCOUNT_LINK_REQUIRED"
      ) {
        setError(
          "You already have an account with this email. Log in with your password, then link Google in Settings.",
        );
      } else {
        setError(
          responseData?.message ||
            "Google sign-in failed. Please try again.",
        );
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  // Existing security verification email request.
  async function handleVerificationRequest() {
    if (!email.trim() || verificationLoading || resendSeconds > 0) {
      return;
    }

    setVerificationLoading(true);
    setVerificationRequested(false);

    try {
      await api.post("/auth/request-security-verification", {
        email: email.trim().toLowerCase(),
      });

      setVerificationRequested(true);
      setResendSeconds(60);
    } catch (err) {
      setError(
        err.response?.data?.message ||
          "Unable to process your verification request. Please try again.",
      );
    } finally {
      setVerificationLoading(false);
    }
  }

  const loginDisabled =
    loading || googleLoading || remainingSeconds > 0 || isSecurityLocked;

  return (
    <main className="min-h-screen bg-white lg:grid lg:grid-cols-2">
      {/* Brand panel */}
      <AuthAside />

      <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-8 lg:px-12">
        <div className="w-full max-w-[440px]">
          <Link
            to="/"
            aria-label="Balnex home"
            className="mb-10 inline-flex lg:hidden"
          >
            <BrandMark />
          </Link>

          <div className="mb-8">
            <h1 className="text-3xl font-bold tracking-tight text-slate-950">
              Sign in to Balnex
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              Enter your details to open your shop account.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-5 "
          >
            {error && (
              <div
                role="alert"
                className={`rounded-2xl border p-4 text-sm ${
                  isSuspended
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : isSecurityLocked
                      ? "border-red-200 bg-red-50 text-red-800"
                      : remainingSeconds > 0
                        ? "border-amber-200 bg-amber-50 text-amber-900"
                        : "border-red-200 bg-red-50 text-red-700"
                }`}
              >
                {isSuspended ? (
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      size={20}
                      className="mt-0.5 shrink-0 text-amber-600"
                    />
                    <div>
                      <p className="font-bold">Business Account Suspended</p>
                      <p className="mt-1 leading-6">{error}</p>
                      <p className="mt-3 text-xs leading-5 text-amber-800">
                        Your business records remain safe and will be available
                        again once your account is reactivated.
                      </p>
                    </div>
                  </div>
                ) : isSecurityLocked ? (
                  <div className="space-y-4">
                    <div className="flex items-start gap-3">
                      <ShieldAlert
                        size={21}
                        className="mt-0.5 shrink-0 text-red-600"
                      />
                      <div>
                        <p className="font-bold">Account Security Locked</p>
                        <p className="mt-1 leading-6">{error}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={handleVerificationRequest}
                      disabled={
                        verificationLoading ||
                        resendSeconds > 0 ||
                        !email.trim()
                      }
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {verificationLoading ? (
                        <LoaderCircle size={17} className="animate-spin" />
                      ) : (
                        <Mail size={17} />
                      )}

                      {verificationLoading
                        ? "Requesting verification..."
                        : resendSeconds > 0
                          ? `Resend available in ${resendSeconds}s`
                          : "Verify Account"}
                    </button>

                    {verificationRequested && (
                      <div className="flex items-start gap-2 rounded-xl bg-emerald-100 p-3 text-emerald-800">
                        <CheckCircle2 size={18} className="mt-0.5 shrink-0" />
                        <p className="text-xs leading-5">
                          If your account requires verification, an email will
                          be sent when eligible. Check your inbox and spam
                          folder.
                        </p>
                      </div>
                    )}
                  </div>
                ) : remainingSeconds > 0 ? (
                  <div className="flex items-start gap-3">
                    <Clock
                      size={21}
                      className="mt-0.5 shrink-0 text-amber-600"
                    />
                    <div>
                      <p className="font-bold">Account Temporarily Locked</p>
                      <p className="mt-1 leading-6">{error}</p>
                      <p className="mt-3 font-semibold">
                        Try again in {remainingSeconds} seconds.
                      </p>
                    </div>
                  </div>
                ) : (
                  error
                )}
              </div>
            )}

            <div>
              <label
                htmlFor="email"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                Work email
              </label>

              <div className="relative">
                <Mail
                  size={17}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />

                <input
                  id="email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setVerificationRequested(false);
                  }}
                  required
                  maxLength={255}
                  placeholder="you@company.com"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3.5 pl-11 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-100/70"
                />
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <label
                  htmlFor="password"
                  className="block text-sm font-semibold text-slate-700"
                >
                  Password
                </label>

                <Link
                  to="/forgot-password"
                  className="text-xs font-semibold text-indigo-600 transition hover:text-indigo-700"
                >
                  Forgot password?
                </Link>
              </div>

              <div className="relative">
                <Lock
                  size={17}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />

                <input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                  maxLength={72}
                  placeholder="Enter your password"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/70 py-3.5 pl-11 pr-12 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:bg-white focus:ring-4 focus:ring-indigo-100/70"
                />

                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={
                    showPassword ? "Hide password" : "Show password"
                  }
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-700"
                >
                  {showPassword ? (
                    <EyeOff size={17} />
                  ) : (
                    <Eye size={17} />
                  )}
                </button>
              </div>
            </div>

            {!isSecurityLocked && (
              <button
                type="submit"
                disabled={loginDisabled}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 py-3.5 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading && (
                  <LoaderCircle size={17} className="animate-spin" />
                )}

                {loading
                  ? "Signing in..."
                  : remainingSeconds > 0
                    ? `Locked (${remainingSeconds}s)`
                    : "Sign in"}
              </button>
            )}

            {/* Google Sign-In */}
            <div className="space-y-3">
              <div className="flex items-center gap-3 text-xs text-slate-400">
                <span className="h-px flex-1 bg-slate-100" />
                <span>OR CONTINUE WITH</span>
                <span className="h-px flex-1 bg-slate-100" />
              </div>

              <GoogleSignInButton
                onCredential={handleGoogleCredential}
                disabled={loginDisabled}
              />

              {googleLoading && (
                <p className="flex items-center justify-center gap-2 text-xs text-indigo-600">
                  <LoaderCircle size={14} className="animate-spin" />
                  Verifying Google account...
                </p>
              )}
            </div>

          </form>

          <p className="mt-7 text-center text-sm text-slate-500">
            Don't have a business account?{" "}
            <Link
              to="/register"
              className="font-semibold text-indigo-600 transition hover:text-indigo-700"
            >
              Create account
            </Link>
          </p>

          <p className="mt-10 text-center text-xs text-slate-400">
            By continuing, you agree to use Balnex responsibly for your
            business operations.
          </p>
        </div>
      </section>
    </main>
  );
}
