import localFont from "next/font/local";

/**
 * The three brand faces, served from files in the repo (src/assets/webfonts).
 *
 * They used to come through `next/font/google`, which downloads the fonts from
 * Google during every build. That download failed about one build in four on CI
 * ("An error occurred in `next/font`"), and a failed build is a failed deploy.
 * The files here are the same Latin-subset variable fonts that build fetched,
 * so nothing a visitor sees changes; the build just no longer needs the network.
 *
 * Each face is declared at exactly the weights the Google setup declared, all
 * pointing at the one variable file. Declaring the whole weight range instead
 * would let bold text in Inter render at a true 700 and reflow the page.
 *
 * The stand-ins shown until a font arrives ("… Fallback": Arial, scaled to the
 * web font's metrics) are written out in globals.css with the numbers the Google
 * setup used, rather than left for Next to work out again from the file: its own
 * figures come out about 1% different, which is enough to move a line break.
 *
 * The options must stay plain literals: Next reads them at compile time.
 */

export const spaceGrotesk = localFont({
  src: [
    { path: "../assets/webfonts/space-grotesk-latin.woff2", weight: "500", style: "normal" },
    { path: "../assets/webfonts/space-grotesk-latin.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-space-grotesk",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Space Grotesk Fallback"],
});

export const inter = localFont({
  src: [
    { path: "../assets/webfonts/inter-latin.woff2", weight: "400", style: "normal" },
    { path: "../assets/webfonts/inter-latin.woff2", weight: "500", style: "normal" },
    { path: "../assets/webfonts/inter-latin.woff2", weight: "600", style: "normal" },
  ],
  variable: "--font-inter",
  display: "swap",
  adjustFontFallback: false,
  fallback: ["Inter Fallback"],
});

export const jetbrainsMono = localFont({
  src: [
    { path: "../assets/webfonts/jetbrains-mono-latin.woff2", weight: "500", style: "normal" },
    { path: "../assets/webfonts/jetbrains-mono-latin.woff2", weight: "700", style: "normal" },
  ],
  variable: "--font-jetbrains-mono",
  display: "swap",
  // Fall back to a real monospace face with the same 0.6em advance, so mono text wraps the same
  // before and after the web font arrives. The default (Arial scaled to 135%) wrapped the header's
  // cluster line onto an extra row on phones and pushed the whole page down when the font landed.
  adjustFontFallback: false,
  fallback: ["Courier New", "Courier", "monospace"],
});
