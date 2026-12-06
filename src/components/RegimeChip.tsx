import type { ChipTier, RegimeChipView } from "@/lib/risk/breaker";

/**
 * One asset's regime chip (FINAL_SWEEP J2, PAUSE_REDUCTION_SPEC §4.5): "SOL ● Open", "BTC ■ Paused ·
 * price move · cooling", "ETH ◐ Surge pricing: 60-min cover only, strikes ≥4%". The one chip the banner,
 * the Risk rules panel and (later) the cover card share; a new tier adds a row to each map below. Never
 * red: a pause is the safety system working.
 */
const TIER_CLASS: Record<ChipTier, string> = {
  open: "badge",
  elevated: "badge",
  surge: "badge badge-orange",
  paused: "badge badge-orange",
  unmeasured: "badge badge-muted",
  unavailable: "badge badge-muted",
};

const GLYPH: Record<ChipTier, string> = {
  open: "●",
  elevated: "◆",
  surge: "◐",
  paused: "■",
  unmeasured: "○",
  unavailable: "○",
};

export function RegimeChip({ chip }: { chip: RegimeChipView }) {
  return (
    // Long words wrap inside the chip on a phone instead of running off the screen.
    <span className={TIER_CLASS[chip.tier]} style={{ whiteSpace: "normal" }} data-regime={chip.symbol} data-tier={chip.tier}>
      {chip.symbol} <span aria-hidden>{GLYPH[chip.tier]}</span> {chip.text}
    </span>
  );
}

export function RegimeChips({ chips, className = "" }: { chips: RegimeChipView[]; className?: string }) {
  return (
    <span className={`flex flex-wrap gap-1.5 ${className}`} data-part="breaker-chips">
      {chips.map((c) => (
        <RegimeChip key={c.symbol} chip={c} />
      ))}
    </span>
  );
}
