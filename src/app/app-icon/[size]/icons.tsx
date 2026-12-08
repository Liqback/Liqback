import { LOGO_MARK_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";

/**
 * The home-screen icons the manifest lists, beside the 64 px favicon (app/icon.tsx). The maskable one fills its
 * square with the orange and keeps the arrow inside the middle 70%, so a phone's circle or squircle mask never
 * cuts it; the others are the favicon's rounded tile, larger.
 */
export const APP_ICONS = [
  { id: "192", px: 192, maskable: false },
  { id: "512", px: 512, maskable: false },
  { id: "maskable-512", px: 512, maskable: true },
] as const;

export type AppIcon = (typeof APP_ICONS)[number];

/** The mark at `px`, drawn from the same 128-unit geometry as the favicon. Also the Apple touch icon (app/apple-icon.tsx). */
export function appIconSvg(px: number, fullBleed: boolean) {
  return (
    <svg width={px} height={px} viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect width="128" height="128" rx={fullBleed ? 0 : LOGO_TILE_RX} fill={LOGO_ORANGE} />
      {fullBleed ? (
        <g transform="translate(19.2 19.2) scale(0.7)">
          <path d={LOGO_MARK_PATH} fill="#FFFFFF" />
        </g>
      ) : (
        <path d={LOGO_MARK_PATH} fill="#FFFFFF" />
      )}
    </svg>
  );
}
