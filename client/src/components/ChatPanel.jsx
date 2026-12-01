import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { LoaderCircle, Mic, Send, SquarePen, X } from "lucide-react";
import api from "../services/api";
import { useBalnexVoice } from "../hooks/useBalnexVoice";
import { apiError } from "../lib/shop";
import { ErrorMessage } from "./ui";

const MAX_LENGTH = 500;

const SUGGESTIONS = {
  HELP: [
    "How do I create an invoice?",
    "How do I record a part payment?",
    "How do I send an email reminder?",
  ],
  DATA: [
    "Who owes me the most?",
    "How much have I collected this month?",
    "Which invoices are overdue?",
    "How do I record a part payment?",
  ],
};

// Only these elements can appear in answers. Links and images are left out,
// because hidden instructions in shop data could use them to leak private
// information. The text of a link is still shown.
const ALLOWED = [
  "p", "strong", "em", "del", "ul", "ol", "li", "br", "hr", "blockquote",
  "h1", "h2", "h3", "h4", "code", "pre",
  "table", "thead", "tbody", "tr", "th", "td",
];

const heading = ({ children }) => (
  <p className="mt-3 font-semibold first:mt-0">{children}</p>
);

const components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
  ul: ({ children }) => (
    <ul className="mt-2 list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 list-decimal space-y-1 pl-5">{children}</ol>
  ),
  pre: ({ children }) => (
    <pre className="mt-2 whitespace-pre-wrap">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-slate-300 p-2 font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-b border-slate-200 p-2">{children}</td>
  ),
};

function Answer({ children }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      allowedElements={ALLOWED}
      unwrapDisallowed
      components={components}
    >
      {children}
    </ReactMarkdown>
  );
}

export default function ChatPanel({ open, onClose }) {
  const [chat, setChat] = useState(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const list = useRef(null);
  const field = useRef(null);
  const isOpen = useRef(open);
  const sending = useRef(false);

  const {
    language,
    setLanguage,
    isListening,
    voiceSupported,
    voiceError,
    interimTranscript,
    startListening,
    stopListening,
    voiceEnabled,
    setVoiceEnabled,
    speak,
    stopSpeaking,
  } = useBalnexVoice({
    onTranscript: (text) =>
      setInput((current) =>
        `${current.trim()} ${text}`.trim().slice(0, MAX_LENGTH),
      ),
  });

  const load = useCallback(async () => {
    try {
      const response = await api.get("/chat");
      setChat(response.data);
      setLoadFailed(false);
      return true;
    } catch (err) {
      setLoadFailed(true);
      setError(apiError(err, "Unable to open the chat."));
      return false;
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    isOpen.current = open;

    if (!open) {
      stopListening();
      stopSpeaking();
      return undefined;
    }

    field.current?.focus();

    const closeOnEscape = (event) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose, stopListening, stopSpeaking]);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat, pending, open]);

  const send = async (text) => {
    const question = text.trim();

    // State updates too late to stop a fast double-click, so use a ref.
    if (!question || sending.current || !chat) return;

    sending.current = true;

    stopListening();
    stopSpeaking();
    setInput("");
    setError("");
    setPending(question);

    try {
      const { data } = await api.post(
        "/chat",
        { message: question, conversationId: chat.conversationId },
        { timeout: 60000 },
      );

      setChat((current) => ({
        mode: data.mode,
        conversationId: data.conversationId,
        messages: [
          ...current.messages,
          { role: "user", content: question },
          { role: "model", content: data.answer },
        ],
      }));

      if (isOpen.current) speak(data.answer.replace(/[*_`#>|]/g, " "));
    } catch (err) {
      const message = apiError(
        err,
        "Balnex couldn't answer. Check your connection, then try again.",
      );

      // Show the current chat, because it may have ended in another tab.
      if (await load()) setError(message);
      setInput((current) => current || question);
    } finally {
      sending.current = false;
      setPending("");
    }
  };

  const startNewChat = async () => {
    stopListening();
    stopSpeaking();
    setError("");

    try {
      await api.post("/chat/reset");
      await load();
      field.current?.focus();
    } catch (err) {
      setError(apiError(err, "Unable to start a new chat."));
    }
  };

  const messages = chat?.messages || [];
  const canUseData = chat?.mode === "DATA";

  return (
    <section
      id="balnex-chat"
      role="dialog"
      aria-labelledby="balnex-chat-title"
      hidden={!open}
      className={`fixed inset-0 z-40 flex-col bg-white lg:inset-auto lg:bottom-24 lg:right-6 lg:h-[min(40rem,calc(100dvh-8rem))] lg:w-[26rem] lg:overflow-hidden lg:rounded-xl lg:border lg:border-slate-200 lg:shadow-xl ${
        open ? "flex" : "hidden"
      }`}
    >
      <header className="flex items-center gap-1 bg-brand-900 py-2 pl-4 pr-2 text-white">
        <div className="min-w-0 flex-1">
          <h2 id="balnex-chat-title" className="font-semibold">
            Ask Balnex
          </h2>
          <p className="text-xs text-brand-100">
            {canUseData
              ? "Your shop's figures and help with Balnex"
              : "Help with using Balnex"}
          </p>
        </div>
        <button
          type="button"
          onClick={startNewChat}
          disabled={!messages.length || Boolean(pending)}
          aria-label="Start a new chat"
          title="Start a new chat"
          className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white/10 disabled:opacity-40"
        >
          <SquarePen size={18} />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close chat"
          className="grid h-11 w-11 place-items-center rounded-lg hover:bg-white/10"
        >
          <X size={20} />
        </button>
      </header>

      <div
        ref={list}
        role="log"
        aria-live="polite"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 text-sm leading-relaxed"
      >
        {!chat && !loadFailed && (
          <p className="text-slate-600">Opening chat...</p>
        )}

        {chat && !messages.length && !pending && (
          <div>
            <p className="font-semibold text-slate-950">
              What would you like to know?
            </p>
            <div className="mt-3 grid gap-2">
              {SUGGESTIONS[canUseData ? "DATA" : "HELP"].map((text) => (
                <button
                  key={text}
                  type="button"
                  onClick={() => send(text)}
                  className="min-h-11 rounded-lg border border-slate-200 px-3 text-left text-sm text-slate-800 hover:bg-brand-50"
                >
                  {text}
                </button>
              ))}
            </div>
            {!canUseData && (
              <p className="mt-4 text-xs text-slate-600">
                Questions about your shop&apos;s figures need an active plan
                that includes Reports and analytics.
              </p>
            )}
          </div>
        )}

        {messages.map((message, index) =>
          message.role === "user" ? (
            <p
              key={index}
              className="ml-10 whitespace-pre-wrap break-words rounded-xl bg-brand-700 px-4 py-2.5 text-white"
            >
              {message.content}
            </p>
          ) : (
            <div
              key={index}
              className="mr-4 break-words rounded-xl bg-slate-100 px-4 py-2.5 text-slate-900"
            >
              <Answer>{message.content}</Answer>
            </div>
          ),
        )}

        {pending && (
          <>
            <p className="ml-10 whitespace-pre-wrap break-words rounded-xl bg-brand-700 px-4 py-2.5 text-white">
              {pending}
            </p>
            <p className="flex items-center gap-2 text-slate-600">
              <LoaderCircle size={16} className="animate-spin" />
              Finding an answer...
            </p>
          </>
        )}
      </div>

      <div className="space-y-2 border-t border-slate-200 p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        {error && (
          <ErrorMessage
            onRetry={
              loadFailed
                ? () => {
                    setError("");
                    load();
                  }
                : undefined
            }
          >
            {error}
          </ErrorMessage>
        )}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
          className="flex items-end gap-2"
        >
          <textarea
            ref={field}
            rows={2}
            maxLength={MAX_LENGTH}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              // Enter also chooses words in some keyboards, so ignore those.
              if (
                event.key === "Enter" &&
                !event.shiftKey &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                send(input);
              }
            }}
            aria-label="Your question"
            placeholder="Type your question"
            className="min-h-11 min-w-0 flex-1 resize-none rounded-lg border border-slate-300 px-3 py-2 text-sm"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={isListening ? stopListening : startListening}
              disabled={Boolean(pending)}
              aria-pressed={isListening}
              aria-label={isListening ? "Stop listening" : "Speak"}
              title={isListening ? "Stop listening" : "Speak"}
              className={`grid h-11 w-11 shrink-0 place-items-center rounded-lg disabled:opacity-50 ${
                isListening
                  ? "bg-rose-100 text-rose-800"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              <Mic size={18} />
            </button>
          )}
          <button
            type="submit"
            disabled={!chat || !input.trim() || Boolean(pending)}
            aria-label="Send"
            title="Send"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-brand-700 text-white hover:bg-brand-800 disabled:opacity-50"
          >
            <Send size={18} />
          </button>
        </form>

        {(isListening || interimTranscript || voiceError) && (
          <p role="status" className="text-xs text-slate-700">
            {voiceError || interimTranscript || "Listening..."}
          </p>
        )}

        <details className="text-xs text-slate-600">
          <summary className="inline-flex min-h-8 cursor-pointer items-center font-medium">
            Voice options and privacy
          </summary>
          <div className="space-y-2 pb-1">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2">
                Voice language
                <select
                  value={language}
                  onChange={(event) => setLanguage(event.target.value)}
                  disabled={isListening}
                  className="rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                >
                  <option value="en">English</option>
                  <option value="ml">മലയാളം</option>
                </select>
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  onChange={(event) => {
                    setVoiceEnabled(event.target.checked);
                    if (!event.target.checked) stopSpeaking();
                  }}
                  className="h-4 w-4 accent-brand-700"
                />
                Read answers aloud
              </label>
            </div>
            <p>
              Your browser may use an online service to understand your voice.
              Balnex only receives the text.
            </p>
            <p>
              {canUseData
                ? "Google Gemini receives your questions, recent chat messages and the shop figures needed to answer. These can include customer names and invoice details."
                : "Google Gemini receives your questions and recent help messages. Balnex doesn't add your shop's figures, so don't type private customer details."}
            </p>
          </div>
        </details>

        <p className="text-xs text-slate-600">
          AI can make mistakes. Check important details in your records.
        </p>
      </div>
    </section>
  );
}
