"use client";

import { useApp } from "@/lib/app-context";
import { FALLBACK_LABEL } from "@/lib/funding";
import { AirbagLogo } from "./AirbagLogo";

/**
 * Why the wallet has no test funds yet, and the way past it: on a Predict faucet refusal,
 * "Test funds are rate-limited by Predict's faucet. [Get test funds from Airbag]" (FINAL_SWEEP B6).
 * Calm ink on paper, never red: the wallet is waiting, not broken. Renders nothing when there is
 * nothing to say. The title and detail are one status run, as CalmNotice does it.
 */
export function FundingNotice({ part = "funding-notice", className = "" }: { part?: string; className?: string }) {
  const { funding } = useApp();
  const n = funding.notice;
  if (!n) return null;
  const sending = n.kind === "fallback-sending";
  return (
    <div data-part={part} data-kind={n.kind} className={`flex items-start gap-3 rounded-lg border-[1.5px] border-ink/25 bg-bone px-3 py-2.5 ${className}`.trim()}>
      <span className="mt-0.5 shrink-0">
        <AirbagLogo size={18} title="" />
      </span>
      <div className="min-w-0 flex-1">
        <p role="status" className="text-[12.5px] leading-snug text-ink-2">
          <span className="font-semibold text-ink">{n.title}</span> {n.detail}
        </p>
        {(n.offerFallback || sending) && (
          <button
            type="button"
            className="key key-primary mt-2 px-3 py-2 text-[13px]"
            onClick={funding.getTestFunds}
            disabled={sending}
            aria-busy={sending}
            data-part="get-test-funds"
          >
            {sending ? "Sending test funds…" : FALLBACK_LABEL}
          </button>
        )}
      </div>
    </div>
  );
}
