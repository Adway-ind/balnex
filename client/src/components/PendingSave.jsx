import { useState } from "react";
import { LoaderCircle } from "lucide-react";
import { checkPendingSave, saveError, usePendingSave } from "../lib/safeSave";

/**
 * Show a save that isn't confirmed, with a safe way to check it.
 *
 * `onSaved` must clear the form. Otherwise, the user could save the same
 * details again with a new key.
 */
export default function PendingSave({ kind, onSaved }) {
  const pending = usePendingSave(kind);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState("");

  if (!pending && !problem) return null;

  const check = async () => {
    setChecking(true);
    setProblem("");

    let response = null;

    try {
      response = await checkPendingSave(kind);
    } catch (error) {
      setProblem(saveError(error, "Unable to check this. Try again."));
    } finally {
      setChecking(false);
    }

    if (response) await onSaved?.(response);
  };

  return (
    <div
      role="alert"
      className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950"
    >
      {pending && (
        <>
          <p className="font-semibold">Not confirmed: {pending.label}</p>
          <p>
            It may have been saved, so don&apos;t enter it again. Check saves it
            only if Balnex hasn&apos;t already.
          </p>
        </>
      )}
      {problem && <p>{problem}</p>}
      {pending ? (
        <button
          type="button"
          onClick={check}
          disabled={checking}
          className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-amber-800 px-4 font-semibold text-white hover:bg-amber-900 disabled:opacity-60"
        >
          {checking && <LoaderCircle size={17} className="animate-spin" />}
          {checking ? "Checking..." : "Check"}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setProblem("")}
          className="min-h-11 rounded-lg font-semibold underline"
        >
          Close
        </button>
      )}
    </div>
  );
}
