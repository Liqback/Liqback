import { compactChip, type ChipTier, type RegimeChipView } from "@/lib/risk/breaker";

/**
 * One asset's regime chip (FINAL_SWEEP J2, PAUSE_REDUCTION_SPEC §4.5): "SOL ● Open", "BTC ■ Paused ·
 * price move · cooling", "ETH ◐ Surge pricing: 60-min cover only, strikes ≥4%". The one chip the banner,
 * the Risk rules panel and (later) the cover card share; a new tier adds a row to each map below. Never
 * red: a pause is the safety system working.
 */
const TIER_CLASS: Record<ChipTier, string> = {
  open: "badge",
  elevated: "badge",
  // DECLUTTER_SPEC §6: an outline and bolder words, not the accent's fill. The glyph and the words say it.
  surge: "badge badge-strong",
  paused: "badge badge-strong",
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

const COMPACT_STYLE = { padding: "2px 7px", whiteSpace: "normal", borderRadius: 12 } as const;

export function RegimeChip({ chip, compact = false }: { chip: RegimeChipView; compact?: boolean }) {
  // In the cover card (DECLUTTER_SPEC B1/RR2) a chip is its first words; the rest is its note.
  const short = compact ? compactChip(chip) : null;
  return (
    // Long words wrap inside the chip on a phone instead of running off the screen. That holds for the compact
    // chip too: one that keeps its whole text (surge terms, "Open · 24h cover paused") is wider than a phone's
    // cover card. A short chip is never wider than its row, so it stays one line and the row keeps its chips
    // side by side; the smaller corner keeps a chip of two lines a rounded box, and a chip of one line a pill.
    <span
      className={TIER_CLASS[chip.tier]}
      style={compact ? COMPACT_STYLE : { whiteSpace: "normal" }}
      data-regime={chip.symbol}
      data-tier={chip.tier}
      title={short?.note}
    >
      {chip.symbol} <span aria-hidden>{GLYPH[chip.tier]}</span> {short ? short.text : chip.text}
    </span>
  );
}

/**
 * The three chips. `part` names the group for tests: the banner and the Risk rules panel are
 * "breaker-chips"; the cover card's compact row has its own name.
 */
export function RegimeChips({
  chips,
  className = "",
  compact = false,
  part = "breaker-chips",
  label,
}: {
  chips: RegimeChipView[];
  className?: string;
  compact?: boolean;
  part?: string;
  label?: string;
}) {
  return (
    <span className={`flex flex-wrap gap-1.5 ${className}`} data-part={part} role={label ? "group" : undefined} aria-label={label}>
      {chips.map((c) => (
        <RegimeChip key={c.symbol} chip={c} compact={compact} />
      ))}
    </span>
  );
}
