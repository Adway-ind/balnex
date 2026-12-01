import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Building2,
  UserRound,
  Mail,
  Lock,
  Eye,
  EyeOff,
  LoaderCircle,
  CheckCircle2,
  ShieldCheck,
  ArrowRight,
} from "lucide-react";
import api from "../services/api";
import AuthAside from "../components/AuthAside";
import { BrandMark } from "../components/ui";
import GoogleSignInButton from "../components/GoogleSignInButton";

export default function Register() {
  const navigate = useNavigate();

  const [form, setForm] = useState({
    businessName: "",
    name: "",
    email: "",
    password: "",
    confirmPassword: "",
  });

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  function handleChange(event) {
    const { name, value } = event.target;

    setForm((current) => ({
      ...current,
      [name]: value,
    }));
  }

  // Shared login completion for both registration methods.
  function completeRegistration(data) {
    const { token, user } = data || {};

    if (!data?.success || !token || !user) {
      throw new Error(
        data?.message ||
          "The server returned an invalid registration response.",
      );
    }

    localStorage.setItem("balnex_token", token);
    localStorage.setItem("balnex_user", JSON.stringify(user));

    navigate("/dashboard", { replace: true });
  }

  // Google registration.
  async function handleGoogleCredential(credential) {
    setError("");

    const businessName = form.businessName.trim();

    if (!businessName) {
      setError(
        "Please enter your business name before continuing with Google.",
      );
      return;
    }

    if (loading || googleLoading) return;

    setGoogleLoading(true);

    try {
      const response = await api.post("/auth/google", {
        credential,
        businessName,
      });

      completeRegistration(response.data);
    } catch (err) {
      const code = err.response?.data?.code;

      if (code === "GOOGLE_ACCOUNT_LINK_REQUIRED") {
        setError(
          "You already have an account with this email. Log in with your password, then link Google in Settings.",
        );
      } else if (code === "BUSINESS_ACCOUNT_SECURITY_LOCKED") {
        setError(
          "Your account requires security verification. Please sign in using your existing login method.",
        );
      } else {
        setError(
          err.response?.data?.message ||
            err.message ||
            "Google registration failed. Please try again.",
        );
      }
    } finally {
      setGoogleLoading(false);
    }
  }

  // Existing email/password registration.
  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    const businessName = form.businessName.trim();
    const name = form.name.trim();
    const email = form.email.trim().toLowerCase();

    if (!businessName || !name || !email) {
      setError("Please complete all required fields.");
      return;
    }

    if (form.password.length < 8 || form.password.length > 72) {
      setError("Password must contain 8 to 72 characters.");
      return;
    }

    if (form.password !== form.confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    if (googleLoading || loading) return;

    setLoading(true);

    try {
      const response = await api.post("/auth/register", {
        businessName,
        name,
        email,
        password: form.password,
      });

      completeRegistration(response.data);
    } catch (err) {
      setError(
        err.response?.data?.message ||
          err.message ||
          "Unable to create your business account. Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }

  const inputClass =
    "w-full rounded-xl border border-slate-200 bg-white py-3 pl-11 pr-11 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10";

  const isBusy = loading || googleLoading;

  return (
    <main className="min-h-screen bg-white lg:grid lg:grid-cols-2">
      {/* Brand panel */}
      <AuthAside />

      <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-8 lg:px-12">
        <div className="w-full max-w-[480px]">
          <Link
            to="/"
            aria-label="Balnex home"
            className="mb-10 inline-flex lg:hidden"
          >
            <BrandMark />
          </Link>

          <div className="mb-7">
            <h1 className="text-3xl font-bold tracking-tight text-slate-950">
              Start your free trial
            </h1>

            <p className="mt-2 text-sm leading-6 text-slate-500">
              Try the Basic plan free for 7 days.
            </p>
          </div>

          <form
            onSubmit={handleSubmit}
            className="space-y-4 "
          >
            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-5 text-red-700"
              >
                {error}
              </div>
            )}

            {/* Business name is required for Google registration */}
            <div>
              <label
                htmlFor="businessName"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                Business name
              </label>

              <div className="relative">
                <Building2
                  size={17}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />

                <input
                  id="businessName"
                  name="businessName"
                  autoComplete="organization"
                  value={form.businessName}
                  onChange={handleChange}
                  required
                  maxLength={150}
                  placeholder="e.g. Acme Solutions"
                  className={inputClass}
                  disabled={isBusy}
                />
              </div>
            </div>

            {/* Google registration */}
            <div className="space-y-3 pt-1">
              <div className="flex items-center gap-3 text-xs font-medium text-slate-400">
                <span className="h-px flex-1 bg-slate-200" />
                <span>REGISTER WITH GOOGLE</span>
                <span className="h-px flex-1 bg-slate-200" />
              </div>

              <GoogleSignInButton
                onCredential={handleGoogleCredential}
                disabled={isBusy}
              />

              {googleLoading && (
                <p className="flex items-center justify-center gap-2 text-xs text-indigo-600">
                  <LoaderCircle size={14} className="animate-spin" />
                  Creating your Balnex workspace...
                </p>
              )}

              <p className="text-center text-xs text-slate-400">
                Or register using your email and password below.
              </p>
            </div>

            <div className="flex items-center gap-3 py-1">
              <span className="h-px flex-1 bg-slate-200" />
              <span className="text-xs font-medium text-slate-400">
                EMAIL REGISTRATION
              </span>
              <span className="h-px flex-1 bg-slate-200" />
            </div>

            {/* Owner name */}
            <div>
              <label
                htmlFor="name"
                className="mb-2 block text-sm font-semibold text-slate-700"
              >
                Owner's full name
              </label>

              <div className="relative">
                <UserRound
                  size={17}
                  className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                />

                <input
                  id="name"
                  name="name"
                  autoComplete="name"
                  value={form.name}
                  onChange={handleChange}
                  required
                  maxLength={150}
                  placeholder="Enter your full name"
                  className={inputClass}
                  disabled={isBusy}
                />
              </div>
            </div>

            {/* Email */}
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
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={form.email}
                  onChange={handleChange}
                  required
                  maxLength={255}
                  placeholder="you@company.com"
                  className={inputClass}
                  disabled={isBusy}
                />
              </div>
            </div>

            {/* Password fields */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <label
                  htmlFor="password"
                  className="mb-2 block text-sm font-semibold text-slate-700"
                >
                  Password
                </label>

                <div className="relative">
                  <Lock
                    size={17}
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                  />

                  <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={form.password}
                    onChange={handleChange}
                    required
                    minLength={8}
                    maxLength={72}
                    placeholder="Create password"
                    className={`${inputClass} pr-10`}
                    disabled={isBusy}
                  />

                  <button
                    type="button"
                    onClick={() => setShowPassword((value) => !value)}
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-700"
                    disabled={isBusy}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="confirmPassword"
                  className="mb-2 block text-sm font-semibold text-slate-700"
                >
                  Confirm password
                </label>

                <div className="relative">
                  <CheckCircle2
                    size={17}
                    className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                  />

                  <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    value={form.confirmPassword}
                    onChange={handleChange}
                    required
                    maxLength={72}
                    placeholder="Confirm password"
                    className={`${inputClass} pr-10`}
                    disabled={isBusy}
                  />

                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((value) => !value)}
                    aria-label={
                      showConfirmPassword
                        ? "Hide confirm password"
                        : "Show confirm password"
                    }
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 transition hover:text-slate-700"
                    disabled={isBusy}
                  >
                    {showConfirmPassword ? (
                      <EyeOff size={16} />
                    ) : (
                      <Eye size={16} />
                    )}
                  </button>
                </div>
              </div>
            </div>

            <p className="flex items-start gap-2 pt-1 text-xs leading-5 text-slate-500">
              <ShieldCheck
                size={15}
                className="mt-0.5 shrink-0 text-emerald-600"
              />
              Your registration creates a new business workspace, with you as
              its owner.
            </p>

            <button
              type="submit"
              disabled={isBusy}
              className="group flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {loading ? (
                <>
                  <LoaderCircle size={17} className="animate-spin" />
                  Creating account...
                </>
              ) : (
                <>
                  Create business account
                  <ArrowRight
                    size={17}
                    className="transition-transform group-hover:translate-x-1"
                  />
                </>
              )}
            </button>

            <p className="text-center text-xs leading-5 text-slate-500">
              By registering, you create a new business workspace and become its
              owner.
            </p>
          </form>

          <p className="mt-7 text-center text-sm text-slate-500">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-semibold text-indigo-600 transition hover:text-indigo-700"
            >
              Sign in
            </Link>
          </p>
        </div>
      </section>
    </main>
  );
}
