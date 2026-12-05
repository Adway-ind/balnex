import { Suspense, lazy, useCallback, useRef, useState } from "react";
import BalnexAgent from "./BalnexAgent";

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
        className="group fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 flex h-14 w-14 items-center justify-center gap-2 rounded-full bg-brand-800 text-sm font-semibold text-white shadow-lg hover:bg-brand-900 lg:bottom-6 lg:right-6 lg:w-auto lg:px-4"
      >
        <BalnexAgent size={26} />
        <span className="sr-only lg:not-sr-only">Ask Balnex</span>
        {/* Says who this is when the mouse or keyboard reaches the button. */}
        {!open && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute bottom-full right-0 mb-3 w-max max-w-[15rem] translate-y-1 rounded-xl bg-white px-3 py-2 text-left text-sm font-normal text-slate-800 opacity-0 shadow-lg ring-1 ring-slate-200 transition duration-150 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
          >
            <span className="block font-semibold text-brand-800">
              Hi, I&apos;m the Balnex agent
            </span>
            Ask me about your shop or how to use Balnex.
            <span className="absolute -bottom-1.5 right-5 h-3 w-3 rotate-45 bg-white ring-1 ring-slate-200 [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
          </span>
        )}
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
