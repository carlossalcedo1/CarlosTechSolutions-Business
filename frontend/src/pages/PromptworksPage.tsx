import { useEffect } from "react";
import { PROMPTWORKS_URL } from "../lib/constants";

// A bare /promptworks link (handed out without the subdomain) sends the
// visitor straight on to the actual site. replace(), not assign(), so Back
// returns to wherever they were before rather than bouncing them here again.
// The button is the fallback for the moment before the redirect lands, or a
// browser that blocks it.
export function PromptworksPage() {
  useEffect(() => {
    window.location.replace(PROMPTWORKS_URL);
  }, []);

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-2xl flex-col items-center justify-center px-4 text-center">
      <h1 className="text-2xl font-semibold text-ink">PromptWorks</h1>
      <p className="mt-2 text-muted">Taking you to PromptWorks…</p>
      <a
        href={PROMPTWORKS_URL}
        className="mt-8 rounded-full bg-ink px-7 py-3 text-[15px] font-medium text-white hover:opacity-90"
      >
        Go to PromptWorks
      </a>
    </div>
  );
}
