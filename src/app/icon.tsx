import { ImageResponse } from "next/og";
import { LOGO_MARK_PATH, LOGO_ORANGE, LOGO_TILE_RX } from "@/lib/logo";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

/** Favicon = the mark ("Return": the orange rounded square and its white arrow), no wordmark. */
export default function Icon() {
  return new ImageResponse(
    (
      <svg width="64" height="64" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect width="128" height="128" rx={LOGO_TILE_RX} fill={LOGO_ORANGE} />
        <path d={LOGO_MARK_PATH} fill="#FFFFFF" />
      </svg>
    ),
    size,
  );
}
