import type { Metadata } from "next";
import { headers } from "next/headers";
import { Footer } from "@/components/Footer";
import { TopBar } from "@/components/TopBar";
import { EMBED } from "@/config/embed";
import { SITE_HOST, SITE_HOSTS, SITE_URL } from "@/lib/brand";
import { coverLinkHref, linkSymbol } from "@/lib/cover-link";
import { isSolanaAddress } from "@/lib/engine/guards";
import { SYMBOLS } from "@/lib/types";

export const metadata: Metadata = {
  title: "Embed",
  description: "Add Liqback cover to any perp UI with one URL: a cover link, an embeddable card and a link button.",
};

const PLACEHOLDER = "<WALLET>";

/** Where this site is served from, for snippets a reader copies onto another site. */
async function siteOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? SITE_HOST;
  // Either production host (the old one still serves the site): the snippet a reader copies names the site's own address.
  if (SITE_HOSTS.includes(host)) return SITE_URL;
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || (local ? "http" : "https");
  return `${proto}://${host}`;
}

function Snippet({ label, code, part }: { label: string; code: string; part: string }) {
  return (
    <div className="mt-4">
      <div className="label">{label}</div>
      <pre
        className="mono mt-2 overflow-x-auto rounded-[10px] border-[1.5px] border-ink bg-bone p-3 text-[12px] leading-relaxed text-ink select-all"
        data-part={part}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** /embed/docs: how another perp front end puts Liqback on a position row. */
export default async function EmbedDocsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const raw = typeof sp.wallet === "string" ? sp.wallet.trim().slice(0, 64) : "";
  const wallet = isSolanaAddress(raw) ? raw : null;
  const symbol = linkSymbol(typeof sp.symbol === "string" ? sp.symbol : null) ?? "SOL";
  const dark = sp.theme === "dark";
  const origin = await siteOrigin();
  const w = wallet ?? PLACEHOLDER;
  const embedQuery = `wallet=${wallet ? encodeURIComponent(wallet) : PLACEHOLDER}&symbol=${symbol}${dark ? "&theme=dark" : ""}`;
  const linkHref = wallet ? coverLinkHref({ wallet, symbol, autostart: true }, origin) : `${origin}/?wallet=${PLACEHOLDER}&symbol=${symbol}&autostart=1`;

  const iframe = `<iframe src="${origin}/embed?${embedQuery}"\n  width="${EMBED.width}" height="${EMBED.height}" style="border:0"\n  title="Liqback cover" loading="lazy"></iframe>`;
  const button = `<a href="${linkHref}"\n  target="_blank" rel="noopener">Get cover on Liqback</a>`;

  return (
    <>
      <TopBar />
      <main className="mx-auto max-w-[1240px] px-4 pb-10 sm:px-6">
        <section className="pt-6 sm:pt-10" aria-labelledby="embed-title">
          <span className="label">For perp front ends</span>
          <h1 id="embed-title" className="font-display mt-2 text-[26px] font-bold leading-tight tracking-tight text-ink sm:text-[36px]">
            Liqback as a URL
          </h1>
          <p className="mt-3 max-w-[640px] text-[15px] leading-relaxed text-ink-2" data-part="embed-pitch">
            Add Liqback cover to any perp UI with one URL.
          </p>
        </section>

        <div className="mt-6 grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="card p-5 sm:p-7 lg:col-span-7">
            <h2 className="font-display text-[20px] font-bold leading-tight">1 · Cover link</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              Opens Liqback on the trader&apos;s Phoenix position (read-only) with the quote on screen. <span className="mono">autostart=1</span>{" "}
              puts focus on the Activate key; the trader still taps it. Nothing is bought by the link.
            </p>
            <Snippet label="Link button" code={button} part="snippet-link" />

            <h2 className="font-display mt-8 text-[20px] font-bold leading-tight">2 · Embedded card</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-ink-2">
              A {EMBED.width}×{EMBED.height} card for a position row: side, leverage, distance to liquidation, and an estimated price for{" "}
              {EMBED.coverPct}% liquidation cover over a {EMBED.windowLabel.replace(" window", "")} window. It runs no script, holds no wallet and
              signs nothing; its button opens Liqback in a new tab.
            </p>
            <Snippet label="Iframe" code={iframe} part="snippet-iframe" />

            <div className="mt-6">
              <div className="label">Parameters</div>
              <ul className="mono mt-2 flex flex-col gap-1 text-[12.5px] text-ink-2">
                <li>
                  <b className="text-ink">wallet</b> — the trader&apos;s Phoenix (mainnet) wallet. Required.
                </li>
                <li>
                  <b className="text-ink">symbol</b> — {SYMBOLS.join(", ")}. Optional; without it, the position nearest liquidation.
                </li>
                <li>
                  <b className="text-ink">autostart=1</b> — link only: focus the Activate key.
                </li>
                <li>
                  <b className="text-ink">theme=dark</b> — card only: the dark palette.
                </li>
              </ul>
            </div>

            <p className="mt-6 text-[12.5px] leading-relaxed text-ink-3" data-part="embed-honesty">
              The card&apos;s price is an estimate: what a new cover pool at the position&apos;s liquidation strike opens at, plus the pool fee.
              The final quote is on Liqback. Positions are read from Phoenix mainnet, read-only; cover runs on Solana devnet (Public Beta ·
              Devnet).
            </p>
          </div>

          <div className="card p-5 sm:p-7 lg:col-span-5">
            <h2 className="font-display text-[20px] font-bold leading-tight">Preview</h2>
            <form method="get" action="/embed/docs" className="mt-3 flex flex-col gap-2">
              <label className="sr-only" htmlFor="embed-wallet">
                Phoenix wallet address
              </label>
              <input
                id="embed-wallet"
                name="wallet"
                defaultValue={raw}
                placeholder="Phoenix trader wallet (mainnet pubkey)"
                spellCheck={false}
                autoComplete="off"
                className="mono min-w-0 rounded-[10px] border-[1.5px] border-ink bg-bone px-3 py-2.5 text-[12.5px] text-ink placeholder:text-ink-3"
              />
              <div className="flex flex-wrap items-center gap-2">
                <select name="symbol" defaultValue={symbol} aria-label="Symbol" className="mono rounded-[10px] border-[1.5px] border-ink bg-bone px-2 py-2 text-[12.5px] text-ink">
                  {SYMBOLS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <select name="theme" defaultValue={dark ? "dark" : "light"} aria-label="Card theme" className="mono rounded-[10px] border-[1.5px] border-ink bg-bone px-2 py-2 text-[12.5px] text-ink">
                  <option value="light">light</option>
                  <option value="dark">dark</option>
                </select>
                <button type="submit" className="key key-ink px-4 py-2 text-[13px]">
                  Preview
                </button>
              </div>
            </form>
            {raw && !wallet && (
              <p className="mt-3 text-[13px] text-red" role="alert">
                That is not a Solana wallet address.
              </p>
            )}
            {/* The card at its real size; on a phone narrower than the card, it scrolls sideways here. */}
            <div className="mt-4 overflow-x-auto">
              {wallet ? (
                <iframe
                  src={`/embed?${embedQuery}`}
                  width={EMBED.width}
                  height={EMBED.height}
                  // colorScheme: the card's document is light-scheme; said here so the dark page does not make
                  // the browser paint an opaque backdrop behind the card's rounded corners.
                  style={{ border: 0, display: "block", colorScheme: "light" }}
                  title="Liqback cover card preview"
                  data-part="embed-preview"
                />
              ) : (
                <p className="text-[13px] leading-relaxed text-ink-3">Paste a Phoenix wallet to see its card and fill in the snippets.</p>
              )}
            </div>
            <p className="mono mt-3 text-[11px] text-ink-3">{shortNote(w)}</p>
          </div>
        </div>
      </main>
      <Footer />
    </>
  );
}

const shortNote = (w: string) => (w === PLACEHOLDER ? `Replace ${PLACEHOLDER} with the trader's wallet.` : "Snippets above use this wallet.");
