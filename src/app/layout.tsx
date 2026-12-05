import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import { Providers } from "@/components/Providers";
import { RELEASE_LABEL, TAGLINE } from "@/lib/config";
import { inter, jetbrainsMono, spaceGrotesk } from "@/lib/fonts";
import { THEME_BOOT, THEME_COLOR } from "@/lib/theme";

const title = `Airbag (${RELEASE_LABEL}) — ${TAGLINE}`;
const description =
  "One-click liquidation insurance for Phoenix perp traders — priced by Predict's pm-AMM and automatically settled by a keeper watching Phoenix oracle and mark.";

// Link previews need absolute image URLs. On Vercel the production domain is known without configuration.
const siteUrl =
  process.env.NEXT_PUBLIC_APP_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: { default: title, template: "%s · Airbag" },
  description,
  applicationName: "Airbag",
  openGraph: { title, description, type: "website", siteName: "Airbag" },
  twitter: { card: "summary_large_image", title, description },
};

// Light unless the visitor picks dark with the header toggle; the system setting never switches it.
export const viewport: Viewport = {
  themeColor: THEME_COLOR.light,
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: THEME_BOOT may set data-theme on <html> before React hydrates.
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
