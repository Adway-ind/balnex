import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Mail,
  ArrowLeft,
  LoaderCircle,
  CheckCircle2,
  ArrowRight,
} from "lucide-react";
import api from "../services/api";
import AuthAside from "../components/AuthAside";
import { BrandMark } from "../components/ui";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      await api.post("/auth/forgot-password", {
        email: email.trim().toLowerCase(),
      });
      setSubmitted(true);
    } catch {
      setError("Unable to process your request. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-white lg:grid lg:grid-cols-2">
      {/* Full-height Balnex brand panel */}
      <AuthAside />

      <section className="flex min-h-screen items-center justify-center px-5 py-10 sm:px-8 lg:px-12">
        <div className="w-full max-w-[460px]">
          <Link
            to="/"
            aria-label="Balnex home"
            className="mb-10 inline-flex lg:hidden"
          >
            <BrandMark />
          </Link>

          <div className="mb-7">
            <h1 className="text-3xl font-bold tracking-tight text-slate-950">
              {submitted ? "Check your inbox" : "Forgot your password?"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              {submitted
                ? "If an account exists with this email, password reset instructions will be sent. Check your spam folder too."
                : "Enter the email address associated with your Balnex account. We'll send instructions to reset your password."}
            </p>
          </div>

          <div className="">
            {submitted ? (
              <div className="py-4 text-center">
                <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
                  <CheckCircle2 size={34} />
                </div>
                <h3 className="mt-5 text-xl font-bold text-slate-900">
                  Reset request submitted
                </h3>
                <p className="mt-2 text-sm leading-6 text-slate-500">
                  If an account exists with this email, password reset
                  instructions will be sent. Check your inbox and spam folder.
                </p>
                <div className="mt-6 rounded-xl bg-slate-50 px-4 py-3 text-left text-sm text-slate-600">
                  <span className="font-semibold text-slate-800">
                    Email address
                  </span>
                  <p className="mt-1 break-all">{email.trim().toLowerCase()}</p>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-5 text-red-700"
                  >
                    {error}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="reset-email"
                    className="mb-2 block text-sm font-semibold text-slate-700"
                  >
                    Registered email address
                  </label>
                  <div className="relative">
                    <Mail
                      size={17}
                      className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400"
                    />
                    <input
                      id="reset-email"
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={255}
                      value={email}
                      onChange={(event) => setEmail(event.target.value)}
                      placeholder="you@company.com"
                      className="w-full rounded-xl border border-slate-200 bg-white py-3 pl-11 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 hover:border-slate-300 focus:border-indigo-500 focus:ring-4 focus:ring-indigo-500/10"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="group flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loading ? (
                    <>
                      <LoaderCircle size={17} className="animate-spin" />
                      Sending reset link...
                    </>
                  ) : (
                    <>
                      Send reset instructions
                      <ArrowRight
                        size={17}
                        className="transition-transform group-hover:translate-x-1"
                      />
                    </>
                  )}
                </button>
              </form>
            )}

            <div className="mt-6 border-t border-slate-100 pt-5">
              <Link
                to="/login"
                className="inline-flex w-full items-center justify-center gap-2 text-sm font-semibold text-slate-600 transition hover:text-indigo-600"
              >
                <ArrowLeft size={16} />
                Back to sign in
              </Link>
            </div>
          </div>

          <p className="mt-7 text-center text-xs text-slate-400">
            Secure business access · Built for growing businesses
          </p>
        </div>
      </section>
    </main>
  );
}
