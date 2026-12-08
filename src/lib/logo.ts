// The mark, "Return": a rescue-orange tile and a white Return-key arrow: straight down, then back to the
// left. It is also an L turned around, so the mark says both halves of the name.
// One 128-unit geometry, drawn by <AirbagLogo/>, the favicon (app/icon.tsx), the link previews
// (lib/server/og.tsx), the payout share card (lib/share-card.ts), the embed card (lib/embed/card.ts) and
// the chart's marker (components/PriceChart.tsx). The tile stays orange and the arrow stays white in both
// themes.
export const LOGO_ORANGE = "#FF4D00";
export const LOGO_TILE_RX = 22;
/**
 * The arrow as one closed outline, clockwise from the top of the stem: a 16-unit stem down the right
 * (x 88 to 104, from y 24), a 16-unit foot back to the left along y 72 to 88, and a head whose tip is at
 * (24, 80). Every straight edge of the stem and foot is on a multiple of 8, so in the 16px favicon
 * (1px = 8 units) they land on whole pixels.
 */
export const LOGO_MARK_POINTS = [
  [88, 24],
  [104, 24],
  [104, 88],
  [56, 88],
  [56, 106],
  [24, 80],
  [56, 54],
  [56, 72],
  [88, 72],
] as const;
/** The same outline as an SVG path: "M88 24L104 24L104 88L56 88L56 106L24 80L56 54L56 72L88 72Z". */
export const LOGO_MARK_PATH = `M${LOGO_MARK_POINTS.map(([x, y]) => `${x} ${y}`).join("L")}Z`;
