import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import { Providers } from "@/components/Providers";
import { SEARCH_INDEXING } from "@/config/launch";
import { PAGE_TITLE, SITE_URL, X_HANDLE } from "@/lib/brand";
import { BRAND } from "@/lib/config";
import { inter, jetbrainsMono, spaceGrotesk } from "@/lib/fonts";
import { ACCENT_BOOT } from "@/lib/accent";
import { DEFAULT_THEME, THEME_BOOT, THEME_COLOR } from "@/lib/theme";

const title = PAGE_TITLE;
const description = `${BRAND}: one-tap liquidation cover for Phoenix perp traders, struck at your own liquidation price, priced by Predict's pm-AMM and settled by a keeper watching the Phoenix mark and oracle. Devnet test funds only.`;

// Link previews need absolute image URLs, and the canonical link and og:url name one address. The production
// deployment answers on several hosts (lib/brand SITE_HOSTS), so there it is the site's own address, whichever host
// was asked and whatever NEXT_PUBLIC_APP_URL says; a preview deployment or a local server keeps its own.
const siteUrl =
  process.env.VERCEL_ENV === "production"
    ? SITE_URL
    : process.env.NEXT_PUBLIC_APP_URL ||
      (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: title, template: `%s · ${BRAND}` },
  description,
  applicationName: BRAND,
  // "./" is the page's own path on metadataBase: each page names itself, on the one address.
  alternates: { canonical: "./" },
  openGraph: { title, description, type: "website", siteName: BRAND, url: "./" },
  twitter: { card: "summary_large_image", title, description, site: X_HANDLE },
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
    // hydrates when the visitor chose light, and ACCENT_BOOT may set the accent's variables on its style.
    <html lang="en" data-theme={DEFAULT_THEME} className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
        {/* After the theme: a visitor's own accent (lib/accent.ts), on <html> before the first paint. The server
            always sends rescue orange. */}
        <script dangerouslySetInnerHTML={{ __html: ACCENT_BOOT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
