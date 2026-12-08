/** Mandatory honesty block for /replay, verbatim from DIFFERENTIATORS F1 §6. Visible without scrolling at 390 px. */
export const REPLAY_HONESTY =
  "Modelled, not a quote. Costs use your entry distance; real premiums rise as price nears your liquidation line. Shows liquidated positions only, not premiums for positions that survived. SOL, BTC and ETH only. Liqback pays on a price touch, not on your account's liquidation event.";

/** The bold lead of the honesty block. */
export const REPLAY_HONESTY_LEAD = "Modelled, not a quote.";

/**
 * FINAL_SWEEP B9: the summary's net line, rolling 1h cover first (24h cover costs about 90% of the
 * payout, so it is not the lead). "+$86.89" when cover comes out ahead, "−$3.50" when it would not.
 */
export function replayNetLine(netUsdc: number): string {
  const cents = Math.round(netUsdc * 100) / 100;
  const sign = cents > 0 ? "+" : cents < 0 ? "−" : "";
  const amount = Math.abs(cents).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `Net with rolling 1h cover: ${sign}$${amount} vs no cover (modelled)`;
}
