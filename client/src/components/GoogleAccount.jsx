import { useEffect, useState } from "react";
import api from "../services/api";
import { apiError } from "../lib/shop";
import GoogleSignInButton from "./GoogleSignInButton";
import { Button, ErrorMessage } from "./ui";

/** Link Google to this account, or unlink it. Both need the password. */
export default function GoogleAccount() {
  const [linked, setLinked] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  useEffect(() => {
    let active = true;

    api
      .get("/auth/google/status")
      .then(({ data }) => active && setLinked(data.data.linked))
      .catch((err) => {
        if (active) {
          setLoadError(apiError(err, "Unable to check Google login."));
        }
      });

    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = () => {
    setLoadError("");
    setAttempt((current) => current + 1);
  };

  const run = async (action) => {
    setSaved("");
    if (!password) {
      setError("Enter your Balnex password first.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      await action();
      setPassword("");
    } catch (err) {
      setError(
        apiError(err, "Balnex couldn't confirm this. Please try again."),
      );
      // The change may have been saved even if its reply was lost.
      retry();
    } finally {
      setBusy(false);
    }
  };

  const link = (credential) => {
    if (busy) return;

    run(async () => {
      const { data } = await api.post("/auth/google/link", {
        credential,
        password,
      });
      setLinked(true);
      setSaved(data.message);
    });
  };

  const unlink = () => {
    if (
      password &&
      !window.confirm(
        "Unlink Google? You'll be logged out on all your devices, and you'll need your password to log in.",
      )
    ) {
      return;
    }

    run(async () => {
      const { data } = await api.post("/auth/google/unlink", { password });

      if (data.data.logged_out) {
        localStorage.removeItem("balnex_token");
        localStorage.removeItem("balnex_user");
        window.location.assign("/login");
        return;
      }
      setLinked(false);
      setSaved(data.message);
    });
  };

  return (
    <section className="space-y-4 border-t border-slate-100 pt-5">
      <div>
        <h3 className="font-semibold text-slate-900">Google login</h3>
        {linked !== null && (
          <p className="mt-1 text-sm text-slate-600">
            {linked
              ? "Google is linked. You can log in with Google or your password. If you don't know your password, log out and use Forgot password before you unlink Google."
              : "Enter your Balnex password, then choose the Google account that uses your Balnex login email."}
          </p>
        )}
      </div>

      {loadError ? (
        <ErrorMessage onRetry={retry}>{loadError}</ErrorMessage>
      ) : linked === null ? (
        <p className="text-sm text-slate-600">Checking Google login...</p>
      ) : (
        <>
          <label className="block max-w-sm">
            <span className="mb-1 block text-sm font-medium text-slate-800">
              Balnex password
            </span>
            <input
              type="password"
              value={password}
              maxLength={72}
              autoComplete="current-password"
              disabled={busy}
              onChange={(event) => setPassword(event.target.value)}
              className="min-h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
            />
          </label>

          {error && <ErrorMessage>{error}</ErrorMessage>}
          {saved && (
            <p
              role="status"
              className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800"
            >
              {saved}
            </p>
          )}

          {linked ? (
            <Button variant="secondary" disabled={busy} onClick={unlink}>
              {busy ? "Unlinking..." : "Unlink Google"}
            </Button>
          ) : (
            <div className="max-w-sm">
              {/* Google's button can't check the password first. */}
              {password ? (
                <GoogleSignInButton onCredential={link} disabled={busy} />
              ) : (
                <p className="text-sm text-slate-600">
                  The Google button will appear once you enter your password.
                </p>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
