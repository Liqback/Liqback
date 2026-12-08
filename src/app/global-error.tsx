"use client";

import "@/styles/globals.css";
import { inter, jetbrainsMono, spaceGrotesk } from "@/lib/fonts";

/** Same promise as `error.tsx`, for a failure in the root layout itself (it replaces the whole document). */
export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`}>
      <body>
        <main className="mx-auto flex min-h-screen max-w-[560px] flex-col justify-center px-4 py-16 sm:px-6">
          <section className="card p-6 sm:p-8" role="alert">
            <span className="label">Liqback could not load</span>
            <h1 className="font-display mt-3 text-[28px] font-bold leading-[1.05] tracking-tight">Your cover is not affected.</h1>
            <p className="mt-4 text-[14.5px] leading-relaxed text-ink-2">
              This is a display error, not a transaction. Policies are stored in this browser and the cover itself is on Solana devnet. Reload to continue.
            </p>
            <button type="button" className="key key-primary mt-6 px-5 py-3 text-[15px]" onClick={() => window.location.reload()}>
              Reload page
            </button>
            {error.message ? <p className="mono mt-5 break-words text-[11.5px] text-ink-3">{error.message.slice(0, 200)}</p> : null}
          </section>
        </main>
      </body>
    </html>
  );
}
