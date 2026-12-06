import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import { Providers } from "@/components/Providers";
import { SEARCH_INDEXING } from "@/config/launch";
import { BRAND, BRAND_LINE, RELEASE_LABEL } from "@/lib/config";
import { inter, jetbrainsMono, spaceGrotesk } from "@/lib/fonts";
import { DEFAULT_THEME, THEME_BOOT, THEME_COLOR } from "@/lib/theme";

const title = `${BRAND} (${RELEASE_LABEL}) — ${BRAND_LINE}`;
const description = `${BRAND}: one-click liquidation cover for Phoenix perp traders, struck at your own liquidation price, priced by Predict's pm-AMM and settled by a keeper watching the Phoenix mark and oracle. Devnet test funds only.`;

// Link previews need absolute image URLs. On Vercel the production domain is known without configuration.
const siteUrl =
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: title, template: `%s · ${BRAND}` },
  description,
  applicationName: BRAND,
  openGraph: { title, description, type: "website", siteName: BRAND },
  twitter: { card: "summary_large_image", title, description },
  // Private until launch: see src/config/launch.ts. Every page inherits this.
  robots: SEARCH_INDEXING
    ? { index: true, follow: true }
    : { index: false, follow: false, googleBot: { index: false, follow: false } },
};

// Dark unless the visitor picks light with the header toggle; the system setting never switches it.
export const viewport: Viewport = {
  themeColor: THEME_COLOR[DEFAULT_THEME],
  colorScheme: DEFAULT_THEME,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // Dark from the server. suppressHydrationWarning: THEME_BOOT takes data-theme off <html> before React
    // hydrates when the visitor chose light.
    <html lang="en" data-theme={DEFAULT_THEME} className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
