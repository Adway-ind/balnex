import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ShieldCheck,
  LoaderCircle,
  AlertTriangle,
  ArrowRight,
} from "lucide-react";
import api from "../services/api";
import AuthAside from "../components/AuthAside";
import { BrandMark } from "../components/ui";

// Share the same request between React StrictMode effect executions.
const verificationRequests = new Map();

function verifyTokenOnce(token) {
  if (!verificationRequests.has(token)) {
    const request = api.post("/auth/verify-security-lock", { token });
    verificationRequests.set(token, request);
  }

  return verificationRequests.get(token);
}

export default function VerifySecurity() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");

  const [status, setStatus] = useState("loading");
  const [message, setMessage] = useState("Verifying your account...");

  useEffect(() => {
    let active = true;

    if (!token) {
      setStatus("error");
      setMessage("Verification token is missing.");
      return;
    }

    setStatus("loading");
    setMessage("Verifying your account...");

    verifyTokenOnce(token)
      .then((response) => {
        if (!active) return;

        setStatus("success");
        setMessage(
          response.data?.message ||
            "Your account has been successfully verified."
        );
      })
      .catch((error) => {
        if (!active) return;

        setStatus("error");
        setMessage(
          error.response?.data?.message ||
            "Unable to verify your account. The link may have expired or already been used."
        );
      });

    return () => {
      active = false;
    };
  }, [token]);

  const isLoading = status === "loading";
  const isSuccess = status === "success";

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
              {isLoading
                ? "Verifying your account"
                : isSuccess
                  ? "Account verified"
                  : "Verification unsuccessful"}
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-500">
              {isLoading
                ? "Please wait while we securely verify your account."
                : isSuccess
                  ? "Your account verification is complete. You can now sign in to Balnex."
                  : "We couldn't complete account verification with this link."}
            </p>
          </div>

          <div className="">
            <div className="flex flex-col items-center py-5 text-center">
              <div
                className={`flex h-20 w-20 items-center justify-center rounded-3xl ${
                  isLoading
                    ? "bg-indigo-50 text-indigo-600"
                    : isSuccess
                      ? "bg-emerald-50 text-emerald-600"
                      : "bg-red-50 text-red-500"
                }`}
              >
                {isLoading && (
                  <LoaderCircle size={39} className="animate-spin" />
                )}
                {isSuccess && <ShieldCheck size={42} />}
                {status === "error" && <AlertTriangle size={40} />}
              </div>

              <h3 className="mt-6 text-xl font-bold text-slate-900">
                {isLoading
                  ? "Checking verification link"
                  : isSuccess
                    ? "Your account is verified!"
                    : "We couldn't verify your account"}
              </h3>

              <p className="mt-3 text-sm leading-6 text-slate-500">
                {message}
              </p>

              {isSuccess && (
                <div className="mt-6 w-full rounded-xl border border-emerald-100 bg-emerald-50 p-4 text-left">
                  <p className="text-sm font-semibold text-emerald-800">
                    Your account access has been restored.
                  </p>
                  <p className="mt-1 text-xs leading-5 text-emerald-700">
                    You can now sign in using your registered email and
                    password.
                  </p>
                </div>
              )}

              {status === "error" && (
                <div className="mt-6 w-full rounded-xl border border-amber-100 bg-amber-50 p-4 text-left">
                  <p className="text-sm font-semibold text-amber-900">
                    What you can do
                  </p>
                  <p className="mt-1 text-xs leading-5 text-amber-800">
                    If the link has expired or was already used, return to
                    login and request a new verification email.
                  </p>
                </div>
              )}

              {!isLoading && (
                <Link
                  to="/login"
                  replace
                  className="group mt-7 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3.5 text-sm font-semibold text-white transition hover:bg-indigo-700"
                >
                  {isSuccess ? "Continue to sign in" : "Return to sign in"}
                  <ArrowRight
                    size={17}
                    className="transition-transform group-hover:translate-x-1"
                  />
                </Link>
              )}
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
