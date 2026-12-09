import Link from "next/link";
import type { ReactNode } from "react";
import { solscanAccount, solscanTx } from "@/lib/config";
import { fmtCstDateTime, fmtNum, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { WINDOW_WORDS, type Activity, type CoverRow, type PublicProfile, type WalletTotals } from "@/lib/stats/activity";

/** Said on every profile and on the leaderboard: what the money here is. */
export const TEST_MONEY_LABEL = "Solana devnet · test money";
/** The leaderboard's empty state: there is no outside wallet yet, and that is said plainly. */
export const LEADERBOARD_EMPTY = "No outside wallets yet. Buy a cover on devnet to be the first.";

const LINK = "underline decoration-ink/30 underline-offset-2 hover:text-ink";

/** "1 h", "15 min", "24 h": a pool's window. */
export function fmtWindow(secs: number | null): string {
  if (secs == null || !Number.isFinite(secs) || secs <= 0) return "—";
  if (secs < 3600) return `${Math.round(secs / 60)} min`;
  const h = secs / 3600;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
}

const STATE_WORDS: Record<CoverRow["state"], string> = {
  open: "Open: no touch yet",
  locked: "Payout locked",
  claimed: "Payout claimed",
  expired: "Ended untouched",
  sold: "Sold back",
};

/** The display name, or the shortened address when the wallet set none (the default). */
export const displayName = (wallet: string, profile: PublicProfile | null | undefined): string => profile?.name ?? shortAddr(wallet);

/**
 * How a wallet is named wherever it is shown: its name and, always beside it, its shortened address, so a name
 * can never pass for another wallet. No name: the shortened address alone.
 */
export function WalletName({ wallet, profile, addressClass = "" }: { wallet: string; profile: PublicProfile | null | undefined; addressClass?: string }) {
  if (!profile?.name) return <span data-part="wallet-name-address">{shortAddr(wallet)}</span>;
  return (
    <>
      <span data-part="wallet-name">{profile.name}</span>{" "}
      <span className={`mono font-normal text-ink-3 ${addressClass}`} data-part="wallet-name-address">
        {shortAddr(wallet)}
      </span>
    </>
  );
}

/** A wallet's colour as a small tile with an ink edge (decoration only: the name beside it is ink). */
export function ProfileTile({ colour, size = 14 }: { colour: string | null | undefined; size?: number }) {
  if (!colour) return null;
  return <span aria-hidden className="inline-block shrink-0 rounded-[4px] border border-ink/40 align-middle" style={{ width: size, height: size, background: colour }} data-part="profile-tile" />;
}

function Total({ label, value, sub, part }: { label: string; value: ReactNode; sub?: ReactNode; part: string }) {
  return (
    <div className="min-w-0" data-part={part}>
      <dt className="label text-[10.5px]">{label}</dt>
      <dd className="mono mt-1 text-[20px] font-semibold leading-tight text-ink">{value}</dd>
      {sub != null && <dd className="mono mt-0.5 text-[11px] leading-snug text-ink-3">{sub}</dd>}
    </div>
  );
}

function Tx({ sig, children }: { sig: string; children: ReactNode }) {
  return (
    <a href={solscanTx(sig)} target="_blank" rel="noopener noreferrer" className={LINK}>
      {children} ↗
    </a>
  );
}

function CoverItem({ row }: { row: CoverRow }) {
  const side = row.side === "long" ? "covers a long (pays if the price falls to the strike)" : row.side === "short" ? "covers a short (pays if the price rises to the strike)" : "pool not indexed";
  return (
    <li className="border-t border-line py-4 first:border-t-0" data-part="profile-cover" data-state={row.state} data-sandbox={row.sandbox ? "1" : "0"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <span className="font-display text-[16px] font-semibold text-ink">
          {row.symbol ?? "Pool"} {row.side === "long" ? "↓" : row.side === "short" ? "↑" : ""} {row.symbol && row.strike != null ? fmtPrice(row.symbol, row.strike) : ""}
        </span>
        <span className={`badge ${row.state === "claimed" || row.state === "locked" ? "badge-green" : "badge-muted"}`} data-part="cover-state">
          {STATE_WORDS[row.state]}
        </span>
        {row.sandbox && (
          <span className="badge badge-muted" data-part="cover-sandbox">
            Sandbox
          </span>
        )}
        {!row.counted && row.notCounted && <span className="mono text-[11px] text-ink-3">{row.notCounted}</span>}
      </div>
      <dl className="mono mt-2 grid grid-cols-2 gap-x-6 gap-y-2 text-[12px] sm:grid-cols-3 lg:grid-cols-6">
        <div>
          <dt className="text-ink-3">Bought</dt>
          <dd className="text-ink">{fmtCstDateTime(row.ts)}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Side</dt>
          <dd className="text-ink">{row.side ? `${row.side === "long" ? "Long" : "Short"}` : "—"}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Window</dt>
          <dd className="text-ink">
            {fmtWindow(row.windowEnd != null && row.windowStart != null ? row.windowEnd - row.windowStart : null)}
            {row.windowEnd != null && <span className="block text-ink-3">ends {fmtCstDateTime(row.windowEnd)}</span>}
          </dd>
        </div>
        <div>
          <dt className="text-ink-3">Premium</dt>
          <dd className="text-ink">{fmtUsd(row.premium, 2)}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Cover</dt>
          <dd className="text-ink">{fmtUsd(row.cover, 2)}</dd>
        </div>
        <div>
          <dt className="text-ink-3">Payout</dt>
          <dd className="text-ink">
            {row.locked ? `${fmtUsd(row.lockedUsd, 2)} locked` : "Not locked"}
            <span className="block text-ink-3">{row.claimedUsd > 0 ? `${fmtUsd(row.claimedUsd, 2)} claimed` : "Not claimed"}</span>
          </dd>
        </div>
      </dl>
      <p className="mono mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-ink-2" data-part="cover-links">
        <span className="text-ink-3">{side}</span>
        {row.buySigs.map((s, i) => (
          <Tx key={s} sig={s}>
            {row.buySigs.length > 1 ? `Buy ${i + 1}` : "Buy"}
          </Tx>
        ))}
        {row.sellSigs.map((s, i) => (
          <Tx key={s} sig={s}>
            {row.sellSigs.length > 1 ? `Sale ${i + 1}` : "Sale"}
          </Tx>
        ))}
        {row.touchSig && <Tx sig={row.touchSig}>{row.simulatedTouch ? "Touch memo (simulated wick)" : "Touch memo"}</Tx>}
        {row.resolveSig && <Tx sig={row.resolveSig}>Resolve</Tx>}
        {row.claimSigs.map((s) => (
          <Tx key={s} sig={s}>
            Claim
          </Tx>
        ))}
        <a href={solscanAccount(row.market)} target="_blank" rel="noopener noreferrer" className={LINK}>
          Pool ↗
        </a>
        <Link href={`/cover/${row.market}`} className={LINK}>
          Policy page →
        </Link>
      </p>
    </li>
  );
}

/** The wallet's totals and its covers in the keeper's window. Zero covers: every total reads zero. */
export function WalletCovers({ rows, totals, scope }: { rows: CoverRow[]; totals: WalletTotals; scope: Activity["scope"] }) {
  return (
    <>
      <section className="card mt-5 px-4 py-5 sm:px-7" aria-labelledby="profile-totals" data-part="profile-totals">
        <h2 id="profile-totals" className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">
          Totals
        </h2>
        <p className="mono mt-1 text-[11.5px] text-ink-3">{TEST_MONEY_LABEL}</p>
        <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-5 min-[420px]:grid-cols-2 lg:grid-cols-5">
          <Total part="total-covers" label="Covers bought" value={fmtNum(totals.covers, 0)} />
          <Total part="total-premium" label="Premiums paid" value={fmtUsd(totals.premium, 2)} sub="mUSDC" />
          <Total part="total-cover" label="Cover bought" value={fmtUsd(totals.cover, 2)} sub="payout if touched" />
          <Total part="total-locked" label="Payouts locked" value={fmtUsd(totals.lockedUsd, 2)} sub={`${fmtNum(totals.lockedCount, 0)} ${totals.lockedCount === 1 ? "cover" : "covers"}`} />
          <Total part="total-claimed" label="Payouts claimed" value={fmtUsd(totals.claimedUsd, 2)} sub={`${fmtNum(totals.claimedCount, 0)} ${totals.claimedCount === 1 ? "claim" : "claims"}`} />
        </dl>
        {totals.notCounted > 0 && (
          <p className="mt-4 text-[13px] leading-relaxed text-ink-2" data-part="profile-not-counted">
            {fmtNum(totals.notCounted, 0)} of these {totals.notCounted === 1 ? "is" : "are"} {totals.sandbox > 0 ? "sandbox or test cover" : "test cover"}, included in the
            totals above and left out of the leaderboard and /stats.
          </p>
        )}
        <p className="mono mt-3 text-[11.5px] text-ink-3" data-part="profile-scope">
          {scope === "recent"
            ? "This keeper build only shares its newest trades: older covers are not listed here yet."
            : `Recent covers only (${WINDOW_WORDS}): older ones drop out of this list and these totals.`}
        </p>
      </section>
      <section className="card mt-5 px-4 py-5 sm:px-7" aria-labelledby="profile-covers" data-part="profile-covers">
        <h2 id="profile-covers" className="font-display text-[22px] font-semibold tracking-[-0.01em] text-ink">
          Recent covers
        </h2>
        {rows.length === 0 ? (
          <p className="mt-2 text-[14px] text-ink-2" data-part="profile-empty">
            No covers bought from this wallet yet.
          </p>
        ) : (
          <ul className="mt-2">
            {rows.map((r) => (
              <CoverItem key={r.market} row={r} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
