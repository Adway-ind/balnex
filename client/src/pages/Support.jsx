import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  ImageIcon,
  LifeBuoy,
  Paperclip,
  Plus,
  RefreshCw,
  Send,
  X,
} from "lucide-react";
import api from "../services/api";
import {
  Button,
  EmptyState,
  ErrorMessage,
  PageHeader,
  Panel,
} from "../components/ui";

const TOPICS = [
  ["BILLING", "Billing and subscription"],
  ["INVOICES", "Invoices and GST"],
  ["REMINDERS", "Reminders and WhatsApp"],
  ["ACCOUNT", "Login and account"],
  ["OTHER", "Something else"],
];
const TOPIC_NAMES = Object.fromEntries(TOPICS);
const STATUS = {
  OPEN: ["Open", "bg-sky-50 text-sky-800"],
  WAITING_ON_SHOP: ["Waiting for you", "bg-amber-50 text-amber-900"],
  RESOLVED: ["Resolved", "bg-emerald-50 text-emerald-800"],
};
const MAX_IMAGE = 2 * 1024 * 1024;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-100";

const errorText = (error, fallback) =>
  error?.response?.data?.message || fallback;

function formatTime(value) {
  if (!value) return "";
  return new Date(value).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function StatusPill({ status }) {
  const [label, style] = STATUS[status] || STATUS.OPEN;
  return (
    <span className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold ${style}`}>
      {label}
    </span>
  );
}

/** Pick one screenshot and keep it as base64. */
function useScreenshot() {
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const inputRef = useRef(null);

  const choose = (event) => {
    const picked = event.target.files?.[0];
    event.target.value = "";
    setError("");
    if (!picked) return;
    if (!IMAGE_TYPES.includes(picked.type)) {
      setError("Only PNG, JPEG or WebP screenshots can be added.");
      return;
    }
    if (picked.size > MAX_IMAGE) {
      setError("The screenshot must be 2 MB or smaller.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setFile({ name: picked.name, data: String(reader.result) });
    reader.onerror = () => setError("The screenshot couldn't be read.");
    reader.readAsDataURL(picked);
  };

  const picker = (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={choose}
      />
      {file ? (
        <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-700">
          <ImageIcon size={15} />
          <span className="truncate">{file.name}</span>
          <button
            type="button"
            onClick={() => setFile(null)}
            className="rounded p-0.5 hover:bg-slate-200"
            aria-label="Remove screenshot"
          >
            <X size={14} />
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
        >
          <Paperclip size={16} /> Add screenshot
        </button>
      )}
      {error && <span className="text-rose-700">{error}</span>}
    </div>
  );

  return { file, picker, clear: () => setFile(null) };
}

function Screenshot({ id }) {
  const [src, setSrc] = useState("");
  const [state, setState] = useState("idle");

  const load = async () => {
    setState("loading");
    try {
      const response = await api.get(`/support/attachments/${id}`);
      const { type, data } = response.data.attachment;
      setSrc(`data:${type};base64,${data}`);
      setState("shown");
    } catch {
      setState("error");
    }
  };

  if (state === "shown") {
    return (
      <a href={src} target="_blank" rel="noreferrer" className="mt-2 block">
        <img src={src} alt="Screenshot" className="max-h-72 rounded-lg border border-slate-200" />
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={load}
      disabled={state === "loading"}
      className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-brand-700 hover:underline"
    >
      <ImageIcon size={14} />
      {state === "error" ? "Couldn't load. Try again" : state === "loading" ? "Loading..." : "View screenshot"}
    </button>
  );
}

function NewRequest({ onCreated, onCancel }) {
  const [topic, setTopic] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const shot = useScreenshot();

  const submit = async (event) => {
    event.preventDefault();
    if (!topic) return setError("Choose a topic.");
    if (!subject.trim()) return setError("Enter a subject.");
    if (!message.trim()) return setError("Describe the problem.");
    setSending(true);
    setError("");
    try {
      const response = await api.post("/support", {
        topic,
        subject: subject.trim(),
        message: message.trim(),
        source: "WEB",
        ...(shot.file ? { attachment: { data: shot.file.data } } : {}),
      });
      onCreated(response.data.ticketId);
    } catch (caught) {
      setError(errorText(caught, "Your request couldn't be sent. Try again."));
    } finally {
      setSending(false);
    }
  };

  return (
    <Panel
      title="New request"
      description="Tell us what's wrong. We usually reply within a few hours."
      action={
        onCancel && (
          <button type="button" onClick={onCancel} className="text-sm font-semibold text-slate-600 hover:text-slate-900">
            Cancel
          </button>
        )
      }
    >
      <form onSubmit={submit} className="space-y-4 p-5">
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Topic</span>
          <select value={topic} onChange={(e) => setTopic(e.target.value)} className={`${inputClass} mt-1`}>
            <option value="">Choose a topic</option>
            {TOPICS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Subject</span>
          <input
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            maxLength={150}
            placeholder="Paid but my plan still shows Trial"
            className={`${inputClass} mt-1`}
          />
        </label>
        <label className="block">
          <span className="text-sm font-medium text-slate-700">Details</span>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={5000}
            rows={6}
            placeholder="What happened, and what did you expect? Include invoice or payment numbers if you have them."
            className={`${inputClass} mt-1`}
          />
        </label>
        {shot.picker}
        {error && <ErrorMessage>{error}</ErrorMessage>}
        <div className="flex justify-end">
          <Button type="submit" disabled={sending}>
            <Send size={16} /> {sending ? "Sending..." : "Send request"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function Conversation({ ticketId, onBack, onChanged }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [sendError, setSendError] = useState("");
  const [busy, setBusy] = useState("");
  const shot = useScreenshot();
  const endRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/support/${ticketId}`);
      setData(response.data);
      setError("");
    } catch (caught) {
      setError(errorText(caught, "This request couldn't be loaded."));
    }
  }, [ticketId]);

  useEffect(() => {
    const first = setTimeout(() => {
      setData(null);
      void load().then(onChanged);
    }, 0);
    return () => clearTimeout(first);
  }, [load, onChanged]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [data]);

  const send = async (event) => {
    event.preventDefault();
    if (!reply.trim()) return setSendError("Write a reply first.");
    setBusy("send");
    setSendError("");
    try {
      await api.post(`/support/${ticketId}/messages`, {
        message: reply.trim(),
        ...(shot.file ? { attachment: { data: shot.file.data } } : {}),
      });
      setReply("");
      shot.clear();
      await load();
      onChanged();
    } catch (caught) {
      setSendError(errorText(caught, "Your reply couldn't be sent. Try again."));
    } finally {
      setBusy("");
    }
  };

  const resolve = async () => {
    setBusy("resolve");
    try {
      await api.post(`/support/${ticketId}/resolve`);
      await load();
      onChanged();
    } catch (caught) {
      setSendError(errorText(caught, "This request couldn't be closed."));
    } finally {
      setBusy("");
    }
  };

  if (error) return <ErrorMessage onRetry={load}>{error}</ErrorMessage>;
  if (!data) return <div className="h-80 animate-pulse rounded-xl bg-slate-100" />;

  const { ticket, messages } = data;
  return (
    <Panel
      title={
        <span className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onBack} className="rounded p-1 hover:bg-slate-100 lg:hidden" aria-label="Back to your requests">
            <ArrowLeft size={18} />
          </button>
          #{ticket.id} {ticket.subject}
        </span>
      }
      description={`${TOPIC_NAMES[ticket.topic] || ticket.topic} · opened ${formatTime(ticket.createdAt)}`}
      action={<StatusPill status={ticket.status} />}
    >
      <div className="max-h-[28rem] space-y-3 overflow-y-auto p-5">
        {messages.map((message) => {
          const mine = message.author === "SHOP";
          return (
            <div key={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
              <div
                className={`max-w-[85%] rounded-xl px-4 py-3 text-sm ${
                  mine ? "bg-brand-700 text-white" : "border border-slate-200 bg-slate-50 text-slate-900"
                }`}
              >
                <p className={`mb-1 text-xs ${mine ? "text-brand-100" : "text-slate-500"}`}>
                  {mine ? "You" : message.authorName} · {formatTime(message.createdAt)}
                </p>
                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                {message.attachment && <Screenshot id={message.attachment.id} />}
              </div>
            </div>
          );
        })}
        <div ref={endRef} />
      </div>
      <form onSubmit={send} className="space-y-3 border-t border-slate-100 p-5">
        {ticket.status === "RESOLVED" && (
          <p className="text-sm text-slate-600">This request is resolved. Reply if you still need help, and it'll open again.</p>
        )}
        <textarea
          value={reply}
          onChange={(e) => setReply(e.target.value)}
          maxLength={5000}
          rows={3}
          placeholder="Write a reply"
          className={inputClass}
        />
        {shot.picker}
        {sendError && <ErrorMessage>{sendError}</ErrorMessage>}
        <div className="flex flex-wrap justify-end gap-2">
          {ticket.status !== "RESOLVED" && (
            <Button variant="secondary" onClick={resolve} disabled={Boolean(busy)}>
              <CheckCircle2 size={16} /> Mark as solved
            </Button>
          )}
          <Button type="submit" disabled={Boolean(busy)}>
            <Send size={16} /> {busy === "send" ? "Sending..." : "Send reply"}
          </Button>
        </div>
      </form>
    </Panel>
  );
}

export default function Support() {
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get("ticket")) || null;
  const creating = params.get("new") === "1";
  const [tickets, setTickets] = useState(null);
  const [error, setError] = useState("");

  const loadList = useCallback(async () => {
    try {
      const response = await api.get("/support");
      setTickets(response.data.tickets || []);
      setError("");
    } catch (caught) {
      setError(errorText(caught, "Your requests couldn't be loaded."));
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => void loadList(), 0);
    const timer = setInterval(() => {
      if (!document.hidden) void loadList();
    }, 30000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [loadList]);

  const open = (id) => setParams(id ? { ticket: String(id) } : {});
  const showForm = creating || (tickets !== null && tickets.length === 0 && !selected);
  const showRight = showForm || selected;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Help and support"
        description="Ask the Balnex team about billing, invoices, reminders or your account."
      >
        <Button variant="secondary" onClick={loadList} aria-label="Refresh">
          <RefreshCw size={16} />
        </Button>
        <Button onClick={() => setParams({ new: "1" })}>
          <Plus size={16} /> New request
        </Button>
      </PageHeader>

      {error && <ErrorMessage onRetry={loadList}>{error}</ErrorMessage>}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className={showRight ? "hidden lg:block" : ""}>
          <Panel title="Your requests">
            {tickets === null ? (
              <div className="space-y-2 p-5">
                {[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-lg bg-slate-100" />)}
              </div>
            ) : tickets.length === 0 ? (
              <EmptyState title="Ask us anything">
                Your requests and our replies will show here.
              </EmptyState>
            ) : (
              <ul className="divide-y divide-slate-100">
                {tickets.map((ticket) => (
                  <li key={ticket.id}>
                    <button
                      type="button"
                      onClick={() => open(ticket.id)}
                      className={`w-full px-5 py-3 text-left hover:bg-slate-50 ${
                        selected === ticket.id ? "bg-brand-50" : ""
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="min-w-0 text-sm font-semibold text-slate-900">
                          {ticket.unread && (
                            <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-marigold-400 align-middle" aria-label="New reply" />
                          )}
                          #{ticket.id} {ticket.subject}
                        </span>
                        <StatusPill status={ticket.status} />
                      </div>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {TOPIC_NAMES[ticket.topic]} · {formatTime(ticket.lastMessageAt)}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className={showRight ? "" : "hidden lg:block"}>
          {showForm ? (
            <NewRequest
              onCreated={(id) => {
                open(id);
                void loadList();
              }}
              onCancel={tickets?.length ? () => open(null) : null}
            />
          ) : selected ? (
            <Conversation ticketId={selected} onBack={() => open(null)} onChanged={loadList} />
          ) : (
            <Panel>
              <div className="flex flex-col items-center px-5 py-16 text-center">
                <LifeBuoy size={32} className="text-brand-700" />
                <p className="mt-3 text-sm font-semibold text-slate-900">Choose a request to see the conversation</p>
                <p className="mt-1 text-sm text-slate-600">Or start a new one if you need help with something else.</p>
              </div>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
