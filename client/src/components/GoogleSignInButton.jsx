
import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";

const GOOGLE_SCRIPT =
  "https://accounts.google.com/gsi/client";

export default function GoogleSignInButton({
  onCredential,
  disabled = false,
}) {
  const buttonRef = useRef(null);
  const callbackRef = useRef(onCredential);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    callbackRef.current = onCredential;
  }, [onCredential]);

  useEffect(() => {
    let cancelled = false;

    function initializeGoogle() {
      if (cancelled || !window.google?.accounts?.id) return;

      const clientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

      if (!clientId) {
        setError("Google Sign-In is not configured.");
        return;
      }

      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => {
          if (response?.credential) {
            callbackRef.current?.(response.credential);
          } else {
            setError("Google did not return a valid credential.");
          }
        },
      });

      if (buttonRef.current) {
        buttonRef.current.innerHTML = "";

        window.google.accounts.id.renderButton(buttonRef.current, {
          type: "standard",
          theme: "outline",
          size: "large",
          text: "continue_with",
          shape: "rectangular",
          width: 320,
        });
      }

      setReady(true);
    }

    if (window.google?.accounts?.id) {
      initializeGoogle();
    } else {
      let script = document.querySelector(
        `script[src="${GOOGLE_SCRIPT}"]`,
      );

      if (!script) {
        script = document.createElement("script");
        script.src = GOOGLE_SCRIPT;
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }

      const handleLoad = () => initializeGoogle();

      script.addEventListener("load", handleLoad);
      script.addEventListener("error", () => {
        if (!cancelled) {
          setError("Unable to load Google Sign-In.");
        }
      });

      return () => {
        cancelled = true;
        script.removeEventListener("load", handleLoad);
      };
    }

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-2">
      <div
        ref={buttonRef}
        className={`flex min-h-10 justify-center ${
          disabled ? "pointer-events-none opacity-50" : ""
        }`}
      />

      {!ready && !error && (
        <p className="flex items-center justify-center gap-2 text-xs text-slate-400">
          <LoaderCircle size={14} className="animate-spin" />
          Loading Google Sign-In...
        </p>
      )}

      {error && (
        <p role="alert" className="text-center text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}
