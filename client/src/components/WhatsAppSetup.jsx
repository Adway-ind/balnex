import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock3, TriangleAlert } from "lucide-react";
import api from "../services/api";
import { Button, ErrorMessage } from "./ui";
import { apiError } from "../lib/shop";

const APP_ID = import.meta.env.VITE_META_APP_ID;
const CONFIG_ID = import.meta.env.VITE_META_CONFIG_ID;
const SDK_ID = "facebook-jssdk";

const READY = {
  icon: CheckCircle2,
  style: "border-emerald-200 bg-emerald-50 text-emerald-900",
};
const WAITING = {
  icon: Clock3,
  style: "border-sky-200 bg-sky-50 text-sky-900",
};
const PROBLEM = {
  icon: TriangleAlert,
  style: "border-amber-300 bg-amber-50 text-amber-950",
};

// What each template status means, and whether the shop can create one.
const TEMPLATE = {
  APPROVED: [
    READY,
    "Approved",
    "Meta has approved your reminder message. Customers must agree before you send one.",
  ],
  PENDING: [
    WAITING,
    "Waiting for Meta",
    "Meta is reviewing your reminder message. You can't send reminders yet.",
  ],
  IN_APPEAL: [
    WAITING,
    "Waiting for Meta",
    "Meta is reviewing an appeal. You can't send reminders yet.",
  ],
  NEEDS_CHECK: [
    WAITING,
    "Needs checking",
    "Balnex needs to check this with Meta. Select Check again.",
  ],
  NOT_CREATED: [
    PROBLEM,
    "Not set up",
    "Create the reminder message and send it to Meta for approval.",
    true,
  ],
  REJECTED: [
    PROBLEM,
    "Rejected",
    "Meta rejected this message. Check WhatsApp Manager, then contact Balnex Support.",
  ],
  PAUSED: [
    PROBLEM,
    "Paused",
    "Meta paused this message, often because of customer feedback. Check WhatsApp Manager.",
  ],
  DISABLED: [
    PROBLEM,
    "Disabled",
    "Meta disabled this message. Contact Balnex Support.",
  ],
  CONTENT_MISMATCH: [
    PROBLEM,
    "Different message found",
    "Your account already has a message with this name, but its text is different. Balnex won't use it. Contact Balnex Support.",
  ],
  WRONG_CATEGORY: [
    PROBLEM,
    "Wrong category",
    "Meta doesn't class this as a Utility message. Balnex won't use it. Contact Balnex Support.",
  ],
};

const OTHER = [
  PROBLEM,
  "Not ready",
  "This message can't be used right now. Check WhatsApp Manager.",
];

function Notice({ type, title, children }) {
  const Icon = type.icon;

  return (
    <div className={`flex gap-3 rounded-lg border p-4 text-sm ${type.style}`}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        <div className="mt-0.5">{children}</div>
      </div>
    </div>
  );
}

// Load Meta's signup. It must use the same API version as the server.
function useFacebook(version) {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!version || !APP_ID) return;

    const start = () => {
      window.FB.init({ appId: APP_ID, xfbml: false, version });
      setReady(true);
    };

    if (window.FB) {
      start();
      return;
    }

    window.fbAsyncInit = start;

    if (!document.getElementById(SDK_ID)) {
      const script = document.createElement("script");
      script.id = SDK_ID;
      script.src = "https://connect.facebook.net/en_US/sdk.js";
      script.async = true;
      script.crossOrigin = "anonymous";
      document.body.appendChild(script);
    }
  }, [version]);

  return ready;
}

// Signup v5 sends a list of account IDs. v4 sends one ID.
function getAccountId(data) {
  const ids = Array.isArray(data?.messaging_account_ids)
    ? data.messaging_account_ids
    : data?.waba_id
      ? [data.waba_id]
      : [];

  // Never guess which account the shop meant.
  return ids.length === 1 ? String(ids[0]) : null;
}

export default function WhatsAppSetup() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const signup = useRef(null);
  const autoChecked = useRef(false);

  const load = useCallback(async () => {
    try {
      const response = await api.get("/whatsapp/connection");
      setData(response.data);
      return response.data;
    } catch (err) {
      setError(apiError(err, "Unable to load your WhatsApp setup."));
      return null;
    }
  }, []);

  // Run one action, then show the latest setup whether or not it worked.
  const run = useCallback(
    async (name, action, fallback) => {
      setBusy(name);
      setError("");
      setMessage("");

      try {
        setMessage((await action()) || "");
      } catch (err) {
        setError(apiError(err, fallback));
      } finally {
        await load();
        setBusy("");
      }
    },
    [load],
  );

  const check = useCallback(
    () =>
      run(
        "check",
        async () => {
          await api.post("/whatsapp/setup/check");
          return "Status updated.";
        },
        "Unable to check with Meta. Try again later.",
      ),
    [run],
  );

  useEffect(() => {
    load().then((result) => {
      // Check once if Meta has sent an update since the last check.
      if (
        result?.available &&
        result.data?.status === "ACTIVE" &&
        result.template?.status === "NEEDS_CHECK" &&
        !autoChecked.current
      ) {
        autoChecked.current = true;
        check();
      }
    });
  }, [load, check]);

  // Meta sends the code and account details separately, in either order.
  const finishSignup = useCallback(() => {
    const current = signup.current;

    if (!current?.code || !current.wabaId) return;

    // The code only works once, so never send it twice.
    signup.current = null;

    run(
      "connect",
      async () => {
        const response = await api.post("/whatsapp/embedded-signup", {
          code: current.code,
          waba_id: current.wabaId,
          phone_number_id: current.phoneNumberId || undefined,
        });
        return response.data.message;
      },
      "Unable to connect WhatsApp. Start the connection again.",
    );
  }, [run]);

  useEffect(() => {
    const stop = (text) => {
      signup.current = null;
      setBusy("");
      setError(text);
    };

    const onMessage = (event) => {
      let origin;
      let payload;

      try {
        origin = new URL(event.origin);
        payload =
          typeof event.data === "string" ? JSON.parse(event.data) : event.data;
      } catch {
        return;
      }

      if (
        !signup.current ||
        origin.protocol !== "https:" ||
        !/(^|\.)facebook\.com$/.test(origin.hostname) ||
        payload?.type !== "WA_EMBEDDED_SIGNUP"
      ) {
        return;
      }

      if (payload.event === "CANCEL" || payload.event === "ERROR") {
        stop(
          payload.data?.error_message ||
            "The WhatsApp connection wasn't finished. Nothing was connected.",
        );
        return;
      }

      if (
        payload.event !== "FINISH" &&
        payload.event !== "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
      ) {
        return;
      }

      const wabaId = getAccountId(payload.data);

      if (!wabaId) {
        stop(
          "Meta didn't return exactly one WhatsApp Business account. Start again and choose one account.",
        );
        return;
      }

      signup.current.wabaId = wabaId;
      signup.current.phoneNumberId = payload.data.phone_number_id
        ? String(payload.data.phone_number_id)
        : "";
      finishSignup();
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [finishSignup]);

  const connection = data?.data;
  const canConnect =
    data?.available && (!connection || connection.status !== "ACTIVE");
  const metaReady = useFacebook(canConnect ? data.graph_version : null);

  const connect = () => {
    setError("");
    setMessage("");
    setBusy("connect");

    const current = {};
    signup.current = current;

    window.FB.login(
      (response) => {
        // Ignore a reply from an earlier attempt.
        if (signup.current !== current) return;

        const code = response?.authResponse?.code;

        if (!code) {
          signup.current = null;
          setBusy("");
          setError(
            "The WhatsApp connection wasn't finished. Nothing was connected.",
          );
          return;
        }

        current.code = code;
        finishSignup();

        // Let the shop start again if Meta never sends the account details.
        setTimeout(() => {
          if (signup.current !== current) return;
          signup.current = null;
          setBusy("");
          setError(
            "Meta didn't return the WhatsApp account details. Nothing was connected. Start again.",
          );
        }, 15000);
      },
      {
        config_id: CONFIG_ID,
        response_type: "code",
        override_default_response_type: true,
        // Version 5 supports WhatsApp Business app numbers by default.
        extras: { version: "v5" },
      },
    );
  };

  const disconnect = () => {
    if (
      window.confirm(
        "Remove WhatsApp from Balnex? You won't be able to send WhatsApp reminders. This doesn't delete your WhatsApp account.",
      )
    ) {
      run(
        "disconnect",
        async () => {
          await api.delete("/whatsapp/connection");
          return "WhatsApp was removed from Balnex.";
        },
        "Unable to remove WhatsApp.",
      );
    }
  };

  const createTemplate = (kind = "TEXT") => {
    const pdf = kind === "PDF";
    const preview = pdf ? data.pdf_template_preview : data.template_preview;

    if (
      window.confirm(
        `Send this message to Meta for approval?${pdf ? " The invoice PDF is attached to it." : ""}\n\n${preview}`,
      )
    ) {
      run(
        pdf ? "pdf-template" : "template",
        async () => {
          await api.post("/whatsapp/setup/template", { kind });
          return "Reminder message checked. See its status below.";
        },
        "Unable to create the reminder message.",
      );
    }
  };

  const templateStatus = data?.template?.status || "NOT_CREATED";
  const [type, title, text, canCreate] = TEMPLATE[templateStatus] || OTHER;
  const pdfStatus = data?.pdf_template?.status || "NOT_CREATED";
  const [pdfType, pdfTitle, pdfText, canCreatePdf] =
    TEMPLATE[pdfStatus] || OTHER;
  const isActive = connection?.status === "ACTIVE";

  return (
    <div className="space-y-4">
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {message && (
        <p role="status" className="text-sm font-medium text-emerald-800">
          {message}
        </p>
      )}
      {!data && !error && (
        <p className="py-5 text-sm text-slate-600">Loading setup...</p>
      )}

      {data && !data.available && (
        <Notice type={WAITING} title="WhatsApp isn't available yet">
          You can&apos;t connect WhatsApp or send WhatsApp reminders at the
          moment. You can still use email reminders.
        </Notice>
      )}

      {connection && (
        <section className="rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-950">
            1. WhatsApp number
          </h3>
          <p className="mt-2 text-lg font-semibold text-slate-950">
            {connection.display_phone_number || "Connected number"}
          </p>
          {connection.verified_name && (
            <p className="text-sm text-slate-600">
              {connection.verified_name}
            </p>
          )}
          <div className="mt-4 space-y-4">
            {isActive && !connection.last_error && (
              <Notice type={READY} title="Connected">
                This number is connected to Balnex.
              </Notice>
            )}
            {(!isActive || connection.last_error) && (
              <Notice
                type={PROBLEM}
                title={isActive ? "Check your account" : "Reminders stopped"}
              >
                {connection.last_error || "Connect WhatsApp again."}
              </Notice>
            )}
            <Button
              variant="secondary"
              onClick={disconnect}
              disabled={Boolean(busy)}
            >
              {busy === "disconnect" ? "Removing..." : "Remove from Balnex"}
            </Button>
          </div>
        </section>
      )}

      {isActive && (
        <section className="rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-950">
            2. Reminder message
          </h3>
          <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            {data.template_preview}
          </p>
          <div className="mt-4">
            {data.template_ready ? (
              <Notice type={type} title={title}>
                {text}
                {data.template?.reason && (
                  <span className="mt-1 block">
                    Reason from Meta: {data.template.reason}
                  </span>
                )}
              </Notice>
            ) : (
              <Notice type={WAITING} title="Setup isn't ready yet">
                Balnex needs a database update before you can set up this
                message. Contact Balnex Support.
              </Notice>
            )}
          </div>
        </section>
      )}

      {isActive && data.template_ready && (
        <section className="rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-950">
            3. Reminder with invoice PDF
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Once Meta approves this, reminders attach the invoice PDF. Until
            then, Balnex sends the message above without it.
          </p>
          <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
            <span className="mb-1 block font-medium text-slate-900">
              📄 invoice PDF
            </span>
            {data.pdf_template_preview}
          </p>
          <div className="mt-4">
            <Notice type={pdfType} title={pdfTitle}>
              {pdfStatus === "APPROVED"
                ? "Meta has approved this message. Reminders now include the invoice PDF."
                : ["PENDING", "IN_APPEAL"].includes(pdfStatus)
                  ? "Meta is reviewing this message. Until it's approved, reminders go out without the PDF."
                  : pdfText}
              {data.pdf_template?.reason && (
                <span className="mt-1 block">
                  Reason from Meta: {data.pdf_template.reason}
                </span>
              )}
            </Notice>
          </div>
        </section>
      )}

      {data?.available && connection && (
        <div className="flex flex-wrap gap-2">
          {isActive && data.template_ready && canCreate && (
            <Button onClick={() => createTemplate()} disabled={Boolean(busy)}>
              {busy === "template" ? "Sending..." : "Create reminder message"}
            </Button>
          )}
          {isActive && data.template_ready && canCreatePdf && (
            <Button
              onClick={() => createTemplate("PDF")}
              disabled={Boolean(busy)}
            >
              {busy === "pdf-template"
                ? "Sending..."
                : "Create PDF reminder message"}
            </Button>
          )}
          {connection.status !== "DISCONNECTED" && (
            <Button
              variant="secondary"
              onClick={check}
              disabled={Boolean(busy)}
            >
              {busy === "check" ? "Checking..." : "Check again"}
            </Button>
          )}
        </div>
      )}

      {canConnect && (
        <section className="rounded-lg border border-slate-200 p-5">
          <h3 className="text-sm font-semibold text-slate-950">
            {connection ? "Connect again" : "Connect WhatsApp"}
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Use a number that&apos;s already in the WhatsApp Business app. Keep
            the app installed, and don&apos;t delete your account. If Meta asks
            you to delete it, stop and contact Balnex Support.
          </p>
          <p className="mt-2 text-sm text-slate-600">
            Meta may charge for messages. Check your payment settings in
            WhatsApp Manager.
          </p>
          <Button
            className="mt-4"
            onClick={connect}
            disabled={!metaReady || !CONFIG_ID || Boolean(busy)}
          >
            {busy === "connect"
              ? "Connecting..."
              : metaReady || !APP_ID || !CONFIG_ID
                ? "Connect WhatsApp"
                : "Loading Meta..."}
          </Button>
          {(!APP_ID || !CONFIG_ID) && (
            <p className="mt-3 text-sm text-amber-900">
              Meta signup isn&apos;t set up yet. Contact Balnex Support.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
