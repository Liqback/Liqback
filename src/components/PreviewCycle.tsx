"use client";

import { useEffect, useState } from "react";
import type { ProofPool } from "@keeper/stats";
import { solscanTx } from "@/lib/config";
import { useStats } from "@/lib/use-stats";
import { poolLabel } from "./ProofStrip";

/**
 * FINAL_SWEEP §3 J3, the sandbox's fallback, "Preview mode": no transaction. When the sandbox cannot
 * open a pool (its caps are full, or the keeper is under its SOL floor), the card plays a real devnet
 * cycle the keeper already ran instead: the /stats "check one pool end to end" pool, its create tx,
 * touch memo, resolve tx and claim tx, one step at a time, each on Solscan. Labelled so nobody takes
 * it for a live trade; nothing in it is made up, and with no such pool on record it says so.
 */
export const PREVIEW_LABEL = "Recorded devnet cycle · not a live trade";

type Step = { key: "create" | "touch" | "resolve" | "claim"; word: string; link: string; line: (p: ProofPool) => string };

const STEPS: Step[] = [
  { key: "create", word: "Arm", link: "create tx", line: () => "The keeper opens the pool and cover is bought in it." },
  {
    key: "touch",
    word: "Wick",
    link: "touch memo",
    line: (p) => (p.touchSimulated ? "A simulated wick touches the trigger; the keeper writes the touch on chain." : "The price touches the trigger; the keeper writes the touch on chain."),
  },
  { key: "resolve", word: "Resolve", link: "resolve tx", line: (p) => (p.side ? `At expiry the keeper resolves the pool ${p.side.toUpperCase()}.` : "At expiry the keeper resolves the pool.") },
  { key: "claim", word: "Paid", link: "claim tx", line: () => "The holder claims 1 mUSDC per winning token." },
];

const STEP_MS = 1800;

export function PreviewCycle({ why }: { why: string }) {
  const { stats, unavailable } = useStats();
  const proof = stats?.proof ?? null;
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (!proof) return;
    // Reduced motion: every step at once.
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setAt(STEPS.length - 1);
      return;
    }
    const id = setInterval(() => setAt((s) => (s + 1) % STEPS.length), STEP_MS);
    return () => clearInterval(id);
  }, [proof]);

  return (
    <section className="rounded-lg border border-ink/25 px-3 py-3" aria-label="Preview mode" data-part="preview-cycle">
      <div className="flex flex-wrap items-center gap-2">
        <span className="label">Preview mode</span>
        <span className="badge badge-muted" data-part="preview-label">
          {PREVIEW_LABEL}
        </span>
      </div>
      <p className="mt-2 text-[12.5px] leading-snug text-ink-2">{why}</p>
      {proof ? (
        <>
          <p className="mono mt-2 text-[11.5px] text-ink-3">{poolLabel(proof)}, played back from its on-chain record:</p>
          <ol className="mt-2 grid gap-1.5">
            {STEPS.map((s, i) => {
              const sig = proof[s.key];
              const on = i <= at;
              return (
                <li key={s.key} className={`flex flex-wrap items-baseline gap-x-2 text-[12.5px] leading-snug ${on ? "text-ink" : "text-ink-3"}`} data-part="preview-step" data-step={s.key} data-on={on}>
                  <span className="mono w-[1.6em] text-ink-3">{String(i + 1).padStart(2, "0")}</span>
                  <span className="font-semibold">{s.word}</span>
                  <span className="min-w-0 flex-1">{s.line(proof)}</span>
                  {sig ? (
                    <a href={solscanTx(sig)} target="_blank" rel="noreferrer" className="hit mono text-[11px] underline decoration-ink/30 underline-offset-2 hover:decoration-orange" data-part="preview-link">
                      {s.link} ↗
                    </a>
                  ) : (
                    <span className="mono text-[11px] text-ink-3">{s.link}: none on record</span>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      ) : (
        <p className="mono mt-2 text-[11.5px] text-ink-3">{unavailable ? "The recorded cycle is unavailable right now." : stats ? "No settled pool on record yet." : "Reading the recorded cycle…"}</p>
      )}
    </section>
  );
}
