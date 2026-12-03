import { ImageResponse } from "next/og";

export const size = { width: 64, height: 64 };
export const contentType = "image/png";

/** Favicon = Logo #4, the rounded square alone (no wordmark). */
export default function Icon() {
  return new ImageResponse(
    (
      <svg width="64" height="64" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
        <rect width="128" height="128" rx="20" fill="#FF4D00" />
        <polygon fill="#FFFFFF" points="64,16 20,110 40,110 64,48" />
        <polygon fill="#FFFFFF" points="64,16 108,110 88,110 64,48" />
        <polygon fill="#FFFFFF" points="48,58 80,58 82,70 46,70" />
        <circle cx="64" cy="88" r="18" fill="#FFFFFF" />
        <circle cx="64" cy="88" r="10" fill="none" stroke="#FF4D00" strokeWidth="3.5" />
      </svg>
    ),
    size,
  );
}
