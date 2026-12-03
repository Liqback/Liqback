import type { Metadata, Viewport } from "next";
import "@/styles/globals.css";
import { Providers } from "@/components/Providers";
import { TAGLINE } from "@/lib/config";
import { inter, jetbrainsMono, spaceGrotesk } from "@/lib/fonts";

const description =
  "One-click liquidation insurance for Phoenix perp traders — priced by Predict's pm-AMM and automatically settled by a keeper watching Phoenix oracle and mark.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"),
  title: { default: `Airbag — ${TAGLINE}`, template: "%s · Airbag" },
  description,
  applicationName: "Airbag",
  openGraph: { title: `Airbag — ${TAGLINE}`, description, type: "website", siteName: "Airbag" },
  twitter: { card: "summary_large_image", title: `Airbag — ${TAGLINE}`, description },
};

export const viewport: Viewport = {
  themeColor: "#F4F1EA",
  colorScheme: "light",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${spaceGrotesk.variable} ${inter.variable} ${jetbrainsMono.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
