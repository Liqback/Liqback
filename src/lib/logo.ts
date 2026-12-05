// Logo C, "Catch": rescue-orange tile, a white bar falling onto a white dome cushion that catches it.
// One 128-unit geometry, drawn by <AirbagLogo/>, the favicon (app/icon.tsx), the link previews
// (lib/server/og.tsx) and the payout share card (lib/share-card.ts). The tile stays orange and the
// marks stay white in both themes.
export const LOGO_ORANGE = "#FF4D00";
export const LOGO_TILE_RX = 22;
export const LOGO_BAR = { x: 56, y: 16, width: 16, height: 40, rx: 3 } as const;
/** Half-dome: centre (64, 108), radius 44, flat side down. */
export const LOGO_DOME = { cx: 64, cy: 108, r: 44 } as const;
export const LOGO_DOME_PATH = `M${LOGO_DOME.cx - LOGO_DOME.r} ${LOGO_DOME.cy}A${LOGO_DOME.r} ${LOGO_DOME.r} 0 0 1 ${LOGO_DOME.cx + LOGO_DOME.r} ${LOGO_DOME.cy}Z`;
