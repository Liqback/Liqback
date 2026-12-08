"use client";

import { useEffect } from "react";

/**
 * Last line of defence: if a screen throws while rendering, say so in plain
 * words and offer a way back, instead of the framework's bare error line.
 * Nothing a trader owns lives in this page's memory: policies are in this
 * browser's storage and the cover itself is on-chain.
 */
export default function RouteError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error("[liqback] screen error:", error);
  }, [error]);

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-[560px] flex-col justify-center px-4 py-16 sm:px-6">
      <section className="card p-6 sm:p-8" role="alert">
        <span className="label">Something broke on this screen</span>
        <h1 className="font-display mt-3 text-[28px] font-bold leading-[1.05] tracking-tight">Your cover is not affected.</h1>
        <p className="mt-4 text-[14.5px] leading-relaxed text-ink-2">
          This is a display error, not a transaction. Policies are stored in this browser and the cover itself is on Solana devnet, so nothing is lost. Try
          the screen again; if it keeps happening, reload the page.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <button type="button" className="key key-primary px-5 py-3 text-[15px]" onClick={reset}>
            Try again
          </button>
          <button type="button" className="key key-outline px-5 py-3 text-[15px]" onClick={() => window.location.reload()}>
            Reload page
          </button>
        </div>
        {error.message ? <p className="mono mt-5 break-words text-[11.5px] text-ink-3">{error.message.slice(0, 200)}</p> : null}
      </section>
    </main>
  );
}
