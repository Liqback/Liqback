import { ImageResponse } from "next/og";
import { appIconSvg } from "./app-icon/[size]/icons";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

/**
 * The Apple touch icon (`<link rel="apple-touch-icon">`, added by Next.js): the mark on a full orange square,
 * because iOS rounds the corners itself.
 */
export default function AppleIcon() {
  return new ImageResponse(appIconSvg(180, true), size);
}
