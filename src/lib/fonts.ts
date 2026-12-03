import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";

export const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-space-grotesk",
  display: "swap",
});

export const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-inter",
  display: "swap",
});

export const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["500", "700"],
  variable: "--font-jetbrains-mono",
  display: "swap",
  // Fall back to a real monospace face with the same 0.6em advance, so mono text wraps the same
  // before and after the web font arrives. The default (Arial scaled to 135%) wrapped the header's
  // cluster line onto an extra row on phones and pushed the whole page down when the font landed.
  adjustFontFallback: false,
  fallback: ["Courier New", "Courier", "monospace"],
});
