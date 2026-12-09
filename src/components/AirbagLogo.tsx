// The mark, "Return": rescue-orange tile, a white Return-key arrow: straight down, then back. Also an L turned around.
// The geometry lives in lib/logo.ts, shared with the favicon, the link previews and the share card.
// The name and the wordmark's text come from lib/brand, so a new mark or wordmark is a change in those two files.
import { BRAND_NAME, WORDMARK } from "@/lib/brand";
import { LOGO_MARK_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";

export function AirbagLogo({
  size = 32,
  className,
  title = BRAND_NAME,
}: {
  size?: number;
  className?: string;
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      // An empty title marks the mark as decoration beside words that already say it: hidden from assistive tech.
      {...(title ? { role: "img", "aria-label": title } : { "aria-hidden": true })}
    >
      {title && <title>{title}</title>}
      {/* The attribute is the brand's orange (what the server sends and what any copy of the SVG keeps); the style
          follows the page's accent, which is that same orange unless the visitor picked their own (lib/accent.ts). */}
      <rect width="128" height="128" rx={LOGO_TILE_RX} fill={LOGO_ORANGE} style={{ fill: `var(--orange, ${LOGO_ORANGE})` }} />
      {/* The Return arrow: down the right side, then back to the left */}
      <path d={LOGO_MARK_PATH} fill="#FFFFFF" />
    </svg>
  );
}

/** Navbar lockup: logo + LIQBACK wordmark (Space Grotesk 700, 0.08em). */
export function AirbagLockup({
  size = 36,
  className = "",
  wordClass = "",
}: {
  size?: number;
  /** Extra classes for the lockup (on a phone the header lets the wordmark drop out of it when the row is full). */
  className?: string;
  /** Extra classes for the wordmark (the header hides it on the narrowest phones). */
  wordClass?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-3 ${className}`.trim()}>
      <AirbagLogo size={size} />
      <span
        className={`font-display font-bold text-ink ${wordClass}`.trim()}
        style={{ letterSpacing: "0.08em", fontSize: Math.round(size * 0.56) }}
      >
        {WORDMARK}
      </span>
    </span>
  );
}
