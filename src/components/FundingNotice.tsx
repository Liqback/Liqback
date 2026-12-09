"use client";

import { useApp } from "@/lib/app-context";
import { FALLBACK_LABEL } from "@/lib/funding";
import { AirbagLogo } from "./AirbagLogo";

/**
 * Why the wallet has no test funds yet, and the way past it: on a Predict faucet refusal,
 * "Predict's test-money faucet is busy. [Get test funds from Liqback]" (DECLUTTER_SPEC §4.6), with
 * "Retry funding" (Predict's faucet again) as a secondary link where `retry` is set. Calm ink on paper,
 * never red: the wallet is waiting, not broken. Renders nothing when there is nothing to say. The title
 * and detail are one status run, as CalmNotice does it.
 */
export function FundingNotice({
  part = "funding-notice",
  className = "",
  retry = false,
  keyAbove = false,
}: {
  part?: string;
  className?: string;
  retry?: boolean;
  /** Finding 6: the card's own key above already gets the test funds, so this box only says why (one orange key at a time). */
  keyAbove?: boolean;
}) {
  const { funding, retryFunding } = useApp();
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
        {(n.offerFallback || sending) && !keyAbove && (
          <button
            type="button"
            className="key key-primary mt-2 px-3 py-2 text-[13px]"
            onClick={funding.getTestFunds}
            disabled={sending}
            aria-busy={sending}
            data-part="get-test-funds"
          >
            {sending ? "Getting test funds…" : FALLBACK_LABEL}
          </button>
        )}
        {retry && !keyAbove && !sending && n.kind !== "fallback-sent" && (
          <button
            type="button"
            className="mt-2 block text-[12px] text-ink-2 underline underline-offset-2 hover:text-ink"
            onClick={retryFunding}
            data-part="retry-funding"
          >
            Retry funding
          </button>
        )}
      </div>
    </div>
  );
}
