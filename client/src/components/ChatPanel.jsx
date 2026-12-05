import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertCircle,
  ArrowUp,
  BadgeIndianRupee,
  Check,
  Copy,
  FileText,
  Mic,
  Settings2,
  SquarePen,
  Users,
  Volume2,
  X,
} from "lucide-react";
import api from "../services/api";
import { useBalnexVoice } from "../hooks/useBalnexVoice";
import { apiError } from "../lib/shop";
import { useShop } from "../lib/shopBrand";
import { ErrorMessage } from "./ui";
import BalnexAgent from "./BalnexAgent";

const MAX_LENGTH = 500;

// Questions about the shop's own figures. Only for plans with data.
const SHOP_QUESTIONS = [
  { icon: Users, label: "Top dues", question: "Who owes me the most?" },
  { icon: BadgeIndianRupee, label: "Collected this month", question: "How much have I collected this month?" },
  { icon: AlertCircle, label: "Overdue invoices", question: "Which invoices are overdue?" },
  { icon: FileText, label: "Billed this month", question: "How much have I billed this month?" },
];

const HOW_TO = [
  "How do I create an invoice?",
  "How do I record a part payment?",
  "How do I send an email reminder?",
];

// Only these elements can appear in answers. Links and images are left out,
// because hidden instructions in shop data could use them to leak private
// information. The text of a link is still shown.
const ALLOWED = [
  "p", "strong", "em", "del", "ul", "ol", "li", "br", "hr", "blockquote",
  "h1", "h2", "h3", "h4", "code", "pre",
  "table", "thead", "tbody", "tr", "th", "td",
];

const heading = ({ children }) => (
  <p className="mt-3 font-semibold text-slate-950 first:mt-0">{children}</p>
);

const components = {
  h1: heading,
  h2: heading,
  h3: heading,
  h4: heading,
  p: ({ children }) => <p className="mt-2 first:mt-0">{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-slate-950">{children}</strong>
  ),
  ul: ({ children }) => (
    <ul className="mt-2 list-disc space-y-1 pl-5 marker:text-slate-400">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 list-decimal space-y-1 pl-5 marker:text-slate-400">{children}</ol>
  ),
  blockquote: ({ children }) => (
    <blockquote className="mt-2 border-l-2 border-brand-200 pl-3 text-slate-600">
      {children}
    </blockquote>
  ),
  code: ({ children }) => (
    <code className="rounded bg-slate-100 px-1 py-0.5 text-[0.85em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-slate-50 p-3">{children}</pre>
  ),
  table: ({ children }) => (
    <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-slate-50">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-slate-200 px-3 py-2 font-semibold text-slate-700">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-slate-100 px-3 py-2 last:border-b-0">{children}</td>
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

/** The agent's face in a round badge. */
function Avatar({ size = "md" }) {
  const sizes = {
    sm: ["h-7 w-7", 16],
    md: ["h-9 w-9", 20],
    lg: ["h-16 w-16", 34],
  };
  const [box, icon] = sizes[size];
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full ${box} ${
        size === "md"
          ? "bg-brand-900 text-marigold-300"
          : "bg-brand-50 text-brand-800"
      }`}
    >
      <BalnexAgent size={icon} />
    </span>
  );
}

const plainText = (text) => text.replace(/[*_`#>|]/g, " ");

function UserMessage({ children }) {
  return (
    <p className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-brand-800 px-4 py-2.5 text-white">
      {children}
    </p>
  );
}

function AgentMessage({ content, canSpeak, onSpeak }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Copying isn't allowed here. The text can still be selected.
    }
  };

  return (
    <div className="flex gap-2.5">
      <Avatar size="sm" />
      <div className="min-w-0 flex-1">
        <p className="mb-1 text-xs font-medium text-slate-500">Balnex agent</p>
        <div className="break-words text-slate-800">
          <Answer>{content}</Answer>
        </div>
        <div className="mt-1 flex gap-1 text-slate-400">
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? "Copied" : "Copy answer"}
            title={copied ? "Copied" : "Copy"}
            className="grid h-8 w-8 place-items-center rounded-md hover:bg-slate-100 hover:text-slate-700"
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
          </button>
          {canSpeak && (
            <button
              type="button"
              onClick={onSpeak}
              aria-label="Read answer aloud"
              title="Read aloud"
              className="grid h-8 w-8 place-items-center rounded-md hover:bg-slate-100 hover:text-slate-700"
            >
              <Volume2 size={15} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

function Typing() {
  return (
    <div className="flex items-center gap-2.5" role="status">
      <Avatar size="sm" />
      <span className="sr-only">Finding an answer...</span>
      <span aria-hidden="true" className="flex gap-1 rounded-2xl bg-slate-100 px-4 py-3">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="h-1.5 w-1.5 animate-bounce rounded-full bg-slate-400"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
    </div>
  );
}

const iconButton =
  "grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 disabled:opacity-40 disabled:hover:bg-transparent";

export default function ChatPanel({ open, onClose }) {
  const shop = useShop();
  const [chat, setChat] = useState(null);
  const [input, setInput] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const list = useRef(null);
  const field = useRef(null);
  const settings = useRef(null);
  const settingsButton = useRef(null);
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
      setShowSettings(false);
      return undefined;
    }

    field.current?.focus();

    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      // Close the settings first, then the chat.
      if (settings.current) {
        setShowSettings(false);
        settingsButton.current?.focus();
      } else {
        onClose();
      }
    };

    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open, onClose, stopListening, stopSpeaking]);

  // Close the settings when someone clicks outside them.
  useEffect(() => {
    if (!showSettings) return undefined;
    const closeOutside = (event) => {
      if (
        !settings.current?.contains(event.target) &&
        !settingsButton.current?.contains(event.target)
      ) {
        setShowSettings(false);
      }
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [showSettings]);

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [chat, pending, open]);

  // Grow the message box with its text, up to about six lines.
  useEffect(() => {
    const box = field.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 144)}px`;
  }, [input]);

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

      if (isOpen.current) speak(plainText(data.answer));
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
  const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;
  const nearLimit = input.length > MAX_LENGTH - 50;

  return (
    <section
      id="balnex-chat"
      role="dialog"
      aria-labelledby="balnex-chat-title"
      hidden={!open}
      className={`fixed inset-0 z-40 flex-col bg-white lg:inset-auto lg:bottom-24 lg:right-6 lg:h-[min(42rem,calc(100dvh-8rem))] lg:w-[28rem] lg:overflow-hidden lg:rounded-2xl lg:border lg:border-slate-200 lg:shadow-2xl ${
        open ? "flex" : "hidden"
      }`}
    >
      <header className="relative flex items-center gap-3 border-b border-slate-200 py-2.5 pl-4 pr-2 pt-[calc(0.625rem+env(safe-area-inset-top))] lg:pt-2.5">
        <Avatar />
        <div className="min-w-0 flex-1">
          <h2 id="balnex-chat-title" className="text-sm font-semibold text-slate-950">
            Balnex agent
          </h2>
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            {canUseData ? "Knows your shop's figures" : "Helps you use Balnex"}
          </p>
        </div>
        <button
          type="button"
          onClick={startNewChat}
          disabled={!messages.length || Boolean(pending)}
          aria-label="Start a new chat"
          title="New chat"
          className={iconButton}
        >
          <SquarePen size={18} />
        </button>
        <button
          ref={settingsButton}
          type="button"
          onClick={() => setShowSettings((value) => !value)}
          aria-expanded={showSettings}
          aria-controls="balnex-chat-settings"
          aria-label="Voice and privacy"
          title="Voice and privacy"
          className={`${iconButton} ${showSettings ? "bg-slate-100 text-slate-800" : ""}`}
        >
          <Settings2 size={18} />
        </button>
        <button type="button" onClick={onClose} aria-label="Close chat" className={iconButton}>
          <X size={20} />
        </button>

        {showSettings && (
          <div
            ref={settings}
            id="balnex-chat-settings"
            className="absolute right-2 top-full z-10 mt-2 w-[min(20rem,calc(100vw-1rem))] space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600 shadow-xl"
          >
            <p className="text-sm font-semibold text-slate-950">Voice and privacy</p>
            <label className="flex items-center justify-between gap-3">
              <span>Voice language</span>
              <select
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                disabled={isListening}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-800"
              >
                <option value="en">English</option>
                <option value="ml">മലയാളം</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>Read every answer aloud</span>
              <input
                type="checkbox"
                checked={voiceEnabled}
                onChange={(event) => {
                  setVoiceEnabled(event.target.checked);
                  if (!event.target.checked) stopSpeaking();
                }}
                className="h-4 w-4 accent-brand-700"
              />
            </label>
            <div className="space-y-2 border-t border-slate-100 pt-3">
              <p>
                Your browser may use an online service to understand your
                voice. Balnex only receives the text.
              </p>
              <p>
                {canUseData
                  ? "Google Gemini receives your questions, recent chat messages and the shop figures needed to answer. These can include customer names and invoice details."
                  : "Google Gemini receives your questions and recent help messages. Balnex doesn't add your shop's figures, so don't type private customer details."}
              </p>
            </div>
          </div>
        )}
      </header>

      <div
        ref={list}
        role="log"
        aria-live="polite"
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 text-sm leading-relaxed"
      >
        {!chat && !loadFailed && (
          <div className="grid h-full place-items-center">
            <Typing />
          </div>
        )}

        {chat && !messages.length && !pending && (
          <div className="flex flex-col items-center text-center">
            <Avatar size="lg" />
            <p className="mt-3 text-base font-semibold text-slate-950">
              {shop?.name ? `Hi ${shop.name}, how can I help?` : "Hi, how can I help?"}
            </p>
            <p className="mt-1 text-sm text-slate-500">
              {canUseData
                ? "Ask about your sales, dues or how to use Balnex."
                : "Ask how to do anything in Balnex."}
            </p>

            {canUseData && (
              <>
                <p className="mb-2 mt-6 self-start text-xs font-medium text-slate-500">
                  Your shop
                </p>
                <div className="grid w-full grid-cols-2 gap-2">
                  {SHOP_QUESTIONS.map(({ icon: Icon, label, question }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => send(question)}
                      className="flex min-h-12 items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left text-sm text-slate-800 transition-colors hover:border-brand-300 hover:bg-brand-50"
                    >
                      <Icon size={16} className="shrink-0 text-brand-700" aria-hidden="true" />
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}

            <p className="mb-2 mt-5 self-start text-xs font-medium text-slate-500">
              How to
            </p>
            <div className="flex w-full flex-wrap gap-2">
              {HOW_TO.map((question) => (
                <button
                  key={question}
                  type="button"
                  onClick={() => send(question)}
                  className="min-h-9 rounded-full border border-slate-200 px-3 text-xs text-slate-700 transition-colors hover:border-brand-300 hover:bg-brand-50"
                >
                  {question.replace(/^How do I /, "").replace(/\?$/, "").replace(/^./, (c) => c.toUpperCase())}
                </button>
              ))}
            </div>

            {!canUseData && (
              <p className="mt-5 text-xs text-slate-500">
                Questions about your shop&apos;s figures need an active plan
                that includes Reports and analytics.
              </p>
            )}
          </div>
        )}

        {messages.map((message, index) =>
          message.role === "user" ? (
            <UserMessage key={index}>{message.content}</UserMessage>
          ) : (
            <AgentMessage
              key={index}
              content={message.content}
              canSpeak={canSpeak}
              onSpeak={() => speak(plainText(message.content), { always: true })}
            />
          ),
        )}

        {pending && (
          <>
            <UserMessage>{pending}</UserMessage>
            <Typing />
          </>
        )}
      </div>

      <div className="space-y-2 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2">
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

        {(isListening || interimTranscript || voiceError) && (
          <p role="status" className="px-1 text-xs text-slate-700">
            {voiceError || interimTranscript || "Listening..."}
          </p>
        )}

        <form
          onSubmit={(event) => {
            event.preventDefault();
            send(input);
          }}
          className="flex items-end gap-1 rounded-2xl border border-slate-300 bg-white py-1.5 pl-3.5 pr-1.5 transition-shadow focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100"
        >
          <textarea
            ref={field}
            rows={1}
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
            placeholder="Ask the Balnex agent"
            className="min-h-9 min-w-0 flex-1 resize-none self-center border-0 bg-transparent py-2 text-sm leading-5 text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-0"
          />
          {voiceSupported && (
            <button
              type="button"
              onClick={isListening ? stopListening : startListening}
              disabled={Boolean(pending)}
              aria-pressed={isListening}
              aria-label={isListening ? "Stop listening" : "Speak"}
              title={isListening ? "Stop listening" : "Speak"}
              className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl disabled:opacity-50 ${
                isListening
                  ? "bg-rose-100 text-rose-700"
                  : "text-slate-500 hover:bg-slate-100 hover:text-slate-800"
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
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-800 text-white hover:bg-brand-900 disabled:bg-slate-200 disabled:text-slate-400"
          >
            <ArrowUp size={18} />
          </button>
        </form>

        <p className="text-center text-[11px] text-slate-500">
          {nearLimit
            ? `${MAX_LENGTH - input.length} characters left`
            : "AI can make mistakes. Check important details in your records."}
        </p>
      </div>
    </section>
  );
}
