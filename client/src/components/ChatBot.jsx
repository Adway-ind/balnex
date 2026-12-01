import { Suspense, lazy, useCallback, useRef, useState } from "react";
import { MessageCircleQuestion } from "lucide-react";

// Load the chat only when it is first opened.
const ChatPanel = lazy(() => import("./ChatPanel"));

export default function ChatBot() {
  const [opened, setOpened] = useState(false);
  const [open, setOpen] = useState(false);
  const button = useRef(null);

  const close = useCallback(() => {
    setOpen(false);
    button.current?.focus();
  }, []);

  return (
    <>
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls="balnex-chat"
        onClick={() => {
          setOpened(true);
          setOpen((value) => !value);
        }}
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 flex h-12 w-12 items-center justify-center gap-2 rounded-full bg-brand-800 text-sm font-semibold text-white shadow-lg hover:bg-brand-900 lg:bottom-6 lg:right-6 lg:w-auto lg:px-4"
      >
        <MessageCircleQuestion size={20} aria-hidden="true" />
        <span className="sr-only lg:not-sr-only">Ask Balnex</span>
      </button>

      {/* Keep the chat after it closes, so a reply can still arrive. */}
      {opened && (
        <Suspense fallback={null}>
          <ChatPanel open={open} onClose={close} />
        </Suspense>
      )}
    </>
  );
}
