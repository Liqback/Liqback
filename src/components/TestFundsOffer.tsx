"use client";

import { Coins } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { TEST_FUNDS_LABEL } from "@/lib/test-funds";

/**
 * The one "Get test funds from Liqback" button, whenever the wallet holds less than one cover costs
 * (DEV_PROMPT_TONIGHT Session 2; the rule is src/lib/funding.ts `testFundsOffer`). Renders nothing while a
 * funding notice is up: that notice carries the same button with its reason. A refusal shows under it in
 * the keeper's words ("already claimed, come back in …", "daily limit reached").
 */
export function TestFundsOffer({
  variant,
  part,
  className = "",
  keyAbove = false,
}: {
  variant: "card" | "menu";
  part: string;
  className?: string;
  /** Finding 6: the cover card's key already gets the test funds; only a refusal is said here. */
  keyAbove?: boolean;
}) {
  const { funding } = useApp();
  const t = funding.testFunds;
  if (!t.offer) return null;
  const sending = t.phase === "sending";
  const spent = t.phase === "refused" && !t.retryable;
  const label = sending ? "Getting test funds…" : TEST_FUNDS_LABEL;
  return (
    <div data-part={part} className={className}>
      {keyAbove ? null : variant === "card" ? (
        // An outline key: Activate Liqback stays the card's one filled key (DECLUTTER_SPEC §1.1), and its own tap
        // asks for test funds too.
        <button
          type="button"
          className="key key-outline w-full px-3 py-2.5 text-[13.5px]"
          onClick={funding.getTestFunds}
          disabled={sending || spent}
          aria-busy={sending}
          data-part="get-test-funds"
        >
          {label}
        </button>
      ) : (
        <button
          type="button"
          className="flex w-full items-center gap-2 rounded-md px-1 py-1.5 text-left font-semibold hover:bg-bone disabled:opacity-50"
          onClick={funding.getTestFunds}
          disabled={sending || spent}
          aria-busy={sending}
          data-part="get-test-funds"
        >
          <Coins size={14} aria-hidden /> {label}
        </button>
      )}
      {t.phase === "refused" && t.error && (
        <p role="status" className="mt-1.5 px-1 text-[12px] leading-snug text-ink-2" data-part="test-funds-refused">
          {t.error}
        </p>
      )}
    </div>
  );
}

/** The small toast once a claim has landed ("Liqback sent 100 test mUSDC and 0.02 SOL for fees to this wallet."). */
export function TestFundsToast() {
  const { funding } = useApp();
  const text = funding.testFunds.toast;
  if (!text) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-4">
      <p role="status" className="mono rounded-full border-[1.5px] border-ink bg-card px-4 py-2 text-[12px] text-ink" data-part="test-funds-toast">
        {text}
      </p>
    </div>
  );
}
