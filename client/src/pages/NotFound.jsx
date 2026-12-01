
import { useNavigate } from "react-router-dom";

export default function NotFound() {
  const navigate = useNavigate();
  const token = localStorage.getItem("balnex_token");

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-50 px-6">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-lg">
        <div className="mb-6 text-sm font-bold tracking-[0.3em] text-blue-700">
          BALNEX
        </div>

        <h1 className="text-8xl font-extrabold tracking-tight text-slate-900">
          404
        </h1>

        <div className="mx-auto mt-4 h-1 w-16 rounded bg-amber-500" />

        <h2 className="mt-6 text-2xl font-bold text-slate-900">
          Page Not Found
        </h2>

        <p className="mt-3 text-base leading-7 text-slate-700">
          The page you're looking for doesn't exist,
          may have been moved, or is temporarily unavailable.
        </p>

        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <button
            onClick={() =>
              navigate(token ? "/dashboard" : "/")
            }
            className="rounded-xl bg-slate-900 px-6 py-3 font-semibold text-white transition hover:bg-slate-800"
          >
            {token ? "Go to Dashboard" : "Back to Home"}
          </button>

          <button
            onClick={() => navigate(-1)}
            className="rounded-xl border border-slate-300 px-6 py-3 font-semibold text-slate-800 transition hover:bg-slate-100"
          >
            Go Back
          </button>
        </div>

        <p className="mt-10 text-sm font-medium text-slate-700">
          © {new Date().getFullYear()} Balnex. All rights reserved.
        </p>
      </div>
    </main>
  );
}
