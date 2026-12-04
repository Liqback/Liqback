"use client";

import { useCallback, useMemo, useState } from "react";
import useSWR from "swr";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { AccountLayout, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { LpPositionAccount, MarketAccount } from "@pm-amm/sdk";
import { i80f48ToNumber, simulateLpDeposit } from "@pm-amm/sdk/math";
import { useApp } from "@/lib/app-context";
import { solscanTx } from "@/lib/config";
import { DEMO_PRESET, liqPriceIsolated } from "@/lib/engine/liq";
import { lpClaimState } from "@/lib/engine/lp-claim";
import { fmtCountdown, fmtNum, fmtPct, fmtPrice, fmtUsd, shortAddr } from "@/lib/format";
import { fetchMarkets, marketState } from "@/lib/pmamm-kit/pm-amm-helpers";
import type { CoverMarketResponse, KeeperMarket } from "@/lib/types";
import { friendlyError } from "@/lib/use-cover";
import { PolicyFeed } from "./PolicyFeed";
import { Card, Pills, TxLink } from "./ui";

type Chip = 50 | 100 | 250 | "max";
const CHIPS: { value: Chip; label: string }[] = [
  { value: 50, label: "$50" },
  { value: 100, label: "$100" },
  { value: 250, label: "$250" },
  { value: "max", label: "Max" },
];
const MAX_CARDS = 8;
const CLAIMED = "Residuals claimed";

type LpNs = { lpPosition: { fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]> } };

interface PoolRow {
  market: KeeperMarket;
  account: MarketAccount | null;
  lp: LpPositionAccount | null;
  /** Winning-side tokens the wallet still holds from this pool (raw); null when not read. */
  winningRaw: bigint | null;
}

export function UnderwriteView() {
  const { keeper, burner, now, prices, refreshKeeper } = useApp();
  const [chip, setChip] = useState<Chip>(100);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ pda: string; kind: "ok" | "err"; text: string; sig?: string } | null>(null);
  const [opening, setOpening] = useState(false);
  const client = burner.client;
  const owner = burner.publicKey;

  const pools = useMemo(() => {
    const all = keeper?.markets ?? [];
    const open = all.filter((m) => !m.resolved && m.endTs > now).sort((a, b) => a.endTs - b.endTs);
    const settled = all.filter((m) => m.resolved || m.endTs <= now).sort((a, b) => b.endTs - a.endTs);
    return [...open, ...settled].slice(0, MAX_CARDS);
    // bucket `now` so the list (and the RPC key below) is stable between ticks
  }, [keeper?.markets, Math.floor(now / 5)]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = pools.map((m) => m.pda).join(",");
  const { data, mutate } = useSWR(
    client && owner && key ? ["underwrite", key, owner.toBase58()] : null,
    async () => {
      const pdas = pools.map((m) => new PublicKey(m.pda));
      // Two batched RPC calls for the whole screen (public devnet RPC rate-limits hard).
      const accounts = await fetchMarkets(client!, pdas);
      const lps = await (client!.program.account as unknown as LpNs).lpPosition.fetchMultiple(
        pdas.map((p) => client!.lpPosition(p, owner!)),
      );
      // Settled pools the wallet underwrote: does it still hold winning tokens? One more batched call,
      // made only when there is such a pool. A failed read leaves "unknown", which keeps the claim key.
      const winning: (bigint | null)[] = pdas.map(() => null);
      const idx = pdas.map((_, i) => i).filter((i) => lps[i] && accounts[i]?.resolved);
      if (idx.length > 0) {
        try {
          const atas = idx.map((i) =>
            getAssociatedTokenAddressSync(accounts[i]!.winningSide === 1 ? client!.yesMint(pdas[i]) : client!.noMint(pdas[i]), owner!),
          );
          const infos = await burner.connection.getMultipleAccountsInfo(atas);
          idx.forEach((i, n) => {
            const info = infos[n];
            winning[i] = info ? AccountLayout.decode(info.data).amount : 0n;
          });
        } catch {
          // unknown stays unknown
        }
      }
      return { accounts, lps, winning };
    },
    { refreshInterval: 15_000, dedupingInterval: 5000, keepPreviousData: true },
  );

  const rows: PoolRow[] = pools.map((market, i) => ({
    market,
    account: data?.accounts[i] ?? null,
    lp: data?.lps[i] ?? null,
    winningRaw: data?.winning[i] ?? null,
  }));
  const openRows = rows.filter((r) => !r.market.resolved && r.market.endTs > now);
  const mine = rows.filter((r) => r.lp && (r.market.resolved || r.market.endTs <= now));

  const balance = burner.balances?.usdc ?? 0;
  const amount = chip === "max" ? Math.max(0, Math.floor(balance - 1)) : chip;

  const run = useCallback(
    async (pda: string, label: string, fn: () => Promise<string>) => {
      setBusy(`${pda}:${label}`);
      setNote(null);
      try {
        const sig = await fn();
        setNote({ pda, kind: "ok", text: label, sig });
        void burner.refresh();
        void mutate();
        refreshKeeper();
      } catch (e) {
        setNote({ pda, kind: "err", text: friendlyError(e) });
      } finally {
        setBusy(null);
      }
    },
    [burner, mutate, refreshKeeper],
  );

  const deposit = (pda: string) =>
    run(pda, "Deposit confirmed", () => client!.send.depositLiquidity(new PublicKey(pda), amount));

  const withdraw = (pda: string) =>
    run(pda, "Withdrawn to wallet", async () => {
      const k = new PublicKey(pda);
      const lp = await client!.fetchLpPosition(k, owner!);
      if (!lp) throw new Error("No liquidity position in this pool.");
      const sig = await client!.send.withdrawLiquidity(k, lp.shares);
      // Withdrawal returns YES + NO tokens; redeem complete pairs back to mUSDC.
      const bal = async (mint: PublicKey) =>
        burner.connection
          .getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner!))
          .then((b) => Number(b.value.amount))
          .catch(() => 0);
      const [yes, no] = await Promise.all([bal(client!.yesMint(k)), bal(client!.noMint(k))]);
      const pairs = Math.min(yes, no);
      if (pairs > 0) return client!.send.redeemPair(k, pairs);
      return sig;
    });

  const settle = (pda: string) =>
    run(pda, CLAIMED, async () => {
      const k = new PublicKey(pda);
      let sig = "";
      try {
        sig = await client!.send.claimLpResiduals(k);
      } catch {
        // nothing left to release is fine; the winnings claim below still applies
      }
      return client!.send.claimWinnings(k).catch((e) => {
        if (sig) return sig;
        throw e;
      });
    });

  const openDemoPool = async () => {
    const sol = prices.SOL;
    if (!sol) return;
    setOpening(true);
    setNote(null);
    try {
      const res = await fetch("/api/cover/market", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          symbol: "SOL",
          side: "long",
          liqPrice: Number(liqPriceIsolated("long", sol.mark, DEMO_PRESET.leverage).toFixed(4)),
          duration: "5m",
          demo: true,
        }),
      });
      const body = (await res.json()) as CoverMarketResponse;
      if (!body.ok) setNote({ pda: "", kind: "err", text: body.error });
      refreshKeeper();
    } catch (e) {
      setNote({ pda: "", kind: "err", text: friendlyError(e) });
    } finally {
      setOpening(false);
    }
  };

  const eventsByMarket = useMemo(() => {
    const map = new Map<string, { policies: number; outstanding: number }>();
    for (const e of keeper?.events ?? []) {
      if (e.wallet === keeper?.keeper) continue;
      const cur = map.get(e.market) ?? { policies: 0, outstanding: 0 };
      if (e.kind === "buy") {
        cur.policies += 1;
        cur.outstanding += e.yes;
      } else if (e.kind === "sell") cur.outstanding -= e.yes;
      map.set(e.market, cur);
    }
    // The feed is the newest events only, so a sale can appear without its purchase: never below zero.
    for (const v of map.values()) v.outstanding = Math.max(0, v.outstanding);
    return map;
  }, [keeper?.events, keeper?.keeper]);

  return (
    <div className="pb-4 pt-10 sm:pt-14">
      <span className="label">Underwrite</span>
      <h1 className="font-display mt-2 max-w-[18ch] text-[40px] font-bold leading-[1.02] tracking-[-0.02em] sm:text-[56px]">
        Earn estimated yield insuring degens.
      </h1>
      <p className="mt-5 max-w-[64ch] text-[16px] leading-relaxed text-ink-2">
        Fund Predict pm-AMM cover pools. Liquidity-release yield is an estimate — not swap-fee APR. Swap fees go to the
        protocol and the market creator, not LPs. LP return comes from pm-AMM liquidity release (dC<sub>t</sub>) and from
        premiums on pools that expire untouched. If a pool is touched, its collateral pays the policyholders.
      </p>

      <div className="mt-8 grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="label">Deposit size</span>
              <Pills label="Deposit size" options={CHIPS} value={chip} onChange={setChip} />
            </div>
            <span className="mono text-[12px] text-ink-2">wallet {fmtNum(balance, 2)} mUSDC</span>
          </div>

          {openRows.length === 0 ? (
            <Card className="p-6 sm:p-8">
              <div className="px-3">
                <h2 className="font-display text-[22px] font-bold">No open pools right now.</h2>
                <p className="mt-2 max-w-[56ch] text-[14px] leading-relaxed text-ink-2">
                  Cover pools open when a trader arms a position and close at expiry. Open the SOL demo pool to see both
                  sides of the market.
                </p>
                <button
                  type="button"
                  className="key key-primary mt-5 px-5 py-3 text-[14px]"
                  onClick={() => void openDemoPool()}
                  disabled={opening || !keeper?.configured || !prices.SOL}
                >
                  {opening ? "Opening pool…" : "Open the SOL demo pool"}
                </button>
                {!keeper?.configured && keeper && (
                  <p className="mt-3 text-[12.5px] text-ink-2">The keeper wallet is not configured on this deployment.</p>
                )}
                {note && note.pda === "" && <p className="mt-3 text-[13px] text-red">{note.text}</p>}
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {openRows.map((r) => (
                <PoolCard
                  key={r.market.pda}
                  row={r}
                  now={now}
                  amount={amount}
                  balance={balance}
                  stats={eventsByMarket.get(r.market.pda) ?? { policies: 0, outstanding: 0 }}
                  busy={busy}
                  note={note?.pda === r.market.pda ? note : null}
                  ready={burner.status === "ready"}
                  onDeposit={() => void deposit(r.market.pda)}
                  onWithdraw={() => void withdraw(r.market.pda)}
                />
              ))}
            </div>
          )}

          {mine.length > 0 && (
            <div className="mt-6">
              <span className="label">Your settled pools</span>
              <ul className="mt-3 flex flex-col gap-2">
                {mine.map((r) => (
                  <SettledRow
                    key={r.market.pda}
                    row={r}
                    note={note?.pda === r.market.pda ? note : null}
                    busy={busy}
                    onClaim={() => void settle(r.market.pda)}
                  />
                ))}
              </ul>
            </div>
          )}
        </div>

        <aside className="lg:col-span-4">
          <Card className="p-5" crosshairs={false}>
            <PolicyFeed limit={3} />
          </Card>
          <Card className="mt-4 p-5" crosshairs={false}>
            <span className="label">Read before you underwrite</span>
            <ul className="mt-3 flex flex-col gap-2 text-[13px] leading-relaxed text-ink-2">
              <li>· You are selling crash insurance. A touched pool pays policyholders $1 per YES from pool collateral.</li>
              <li>· Yield figures are model estimates from the pm-AMM curve, not a promise and not fee APR.</li>
              <li>· Demo pools can be triggered by the labelled wick simulator. Expect them to pay out.</li>
              <li>· Everything here is Solana devnet with test mUSDC.</li>
            </ul>
          </Card>
        </aside>
      </div>
    </div>
  );
}

/** One settled pool the wallet underwrote. Once nothing is left to take, the claim key goes: the row is a record, not a to-do. */
function SettledRow({
  row: r,
  note,
  busy,
  onClaim,
}: {
  row: PoolRow;
  note: { kind: "ok" | "err"; text: string; sig?: string } | null;
  busy: string | null;
  onClaim: () => void;
}) {
  const claim = lpClaimState({ resolved: Boolean(r.market.resolved), pool: r.account, lp: r.lp, winningTokensRaw: r.winningRaw });
  // Right after a claim the chain read is a moment behind: the receipt stands in for it, unless the
  // wallet is seen to still hold winning tokens (the second half of the claim did not land).
  const justClaimed = note?.kind === "ok" && note.text === CLAIMED && !(r.winningRaw != null && r.winningRaw > 0n);
  const done = claim === "claimed" || justClaimed;
  return (
    <li className="card flex flex-wrap items-center justify-between gap-3 px-4 py-3">
      <div>
        <div className="font-display text-[15px] font-bold">
          {r.market.symbol} {r.market.dir === "DN" ? "↓" : "↑"} {fmtPrice(r.market.symbol, r.market.strike)}
        </div>
        <div className="mono mt-0.5 text-[11.5px] text-ink-2">
          {r.market.resolved
            ? r.market.resolved.side === "yes"
              ? "resolved YES · touched · collateral paid policyholders"
              : "resolved NO · untouched · underwriters keep the premium"
            : "keeper is resolving…"}
        </div>
      </div>
      <div className="flex items-center gap-3">
        {note && (
          <span className={`text-[12px] ${note.kind === "ok" ? "text-green" : "text-red"}`}>
            {note.text} {note.sig && <TxLink href={solscanTx(note.sig)}>tx ↗</TxLink>}
          </span>
        )}
        {done ? (
          !note && <span className="badge badge-muted">Claimed</span>
        ) : (
          <button
            type="button"
            className="key key-outline px-4 py-2 text-[13px]"
            disabled={!r.market.resolved || busy !== null}
            onClick={onClaim}
          >
            {busy === `${r.market.pda}:${CLAIMED}` ? "Claiming…" : "Claim residuals"}
          </button>
        )}
      </div>
    </li>
  );
}

function PoolCard({
  row,
  now,
  amount,
  balance,
  stats,
  busy,
  note,
  ready,
  onDeposit,
  onWithdraw,
}: {
  row: PoolRow;
  now: number;
  amount: number;
  balance: number;
  stats: { policies: number; outstanding: number };
  busy: string | null;
  note: { kind: "ok" | "err"; text: string; sig?: string } | null;
  ready: boolean;
  onDeposit: () => void;
  onWithdraw: () => void;
}) {
  const { market: m, account, lp } = row;
  const left = Math.max(0, m.endTs - now);
  const s = account ? marketState(account, now) : null;

  const est = useMemo(() => {
    if (!account || !s || s.lEff <= 0 || amount <= 0) return null;
    const sim = simulateLpDeposit(
      amount * 1_000_000,
      Math.min(0.9999, Math.max(0.0001, s.price)),
      s.lEff,
      Math.max(1, i80f48ToNumber(account.totalLpShares)),
      s.secondsLeft,
      i80f48ToNumber(account.lZero),
    );
    // estDailyYield is a per-day rate; for a pool shorter than a day, show what
    // the remaining window can actually release.
    const days = Math.min(1, s.secondsLeft / 86_400);
    return { usd: (sim.estDailyYield * days) / 1_000_000, sharePct: sim.poolSharePct, daily: s.secondsLeft >= 86_400 };
    // re-estimate every ~5 s, not every render
  }, [account, amount, Math.floor(now / 5)]); // eslint-disable-line react-hooks/exhaustive-deps

  const depth = s ? s.x / 1_000_000 : null;
  const util = depth != null && stats.outstanding + depth > 0 ? stats.outstanding / (stats.outstanding + depth) : 0;
  const deposited = lp ? Number(lp.collateralDeposited.toString()) / 1_000_000 : 0;
  const tooLate = left < 45;
  // The keeper has recorded a touch: the pool resolves YES at expiry whatever the AMM still quotes.
  const touched = Boolean(m.touch);
  const isBusy = (label: string) => busy === `${m.pda}:${label}`;

  return (
    <Card className="flex flex-col p-5" crosshairs={false}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-[19px] font-bold leading-none">
              {m.symbol} {m.dir === "DN" ? "crash" : "squeeze"} cover
            </h3>
            {m.demo ? <span className="badge">Demo pool</span> : <span className="badge badge-green">Live prices</span>}
            {touched && <span className="badge badge-orange">Touched</span>}
          </div>
          <p className="mono mt-1.5 text-[11.5px] text-ink-2">
            {touched
              ? `barrier ${fmtPrice(m.symbol, m.strike)} touched · pays out in ${fmtCountdown(left)}`
              : `touches ${fmtPrice(m.symbol, m.strike)} · closes in ${fmtCountdown(left)}`}
          </p>
        </div>
        <Link href={`/cover/${m.pda}`} className="mono shrink-0 whitespace-nowrap text-[11px] text-ink-3 underline underline-offset-2">
          {shortAddr(m.pda)}
        </Link>
      </div>

      <dl className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3">
        <div>
          <dt className="label flex items-center gap-1.5">
            Est. yield <span className="badge badge-muted !px-1.5 !py-0.5 !text-[9px]">Estimate</span>
          </dt>
          {touched ? (
            <>
              <dd className="mono mt-1 text-[20px] font-bold leading-none text-ink-3">—</dd>
              <dd className="mono mt-1 text-[10.5px] text-ink-3">touched · no estimate</dd>
            </>
          ) : (
            <>
              <dd className="mono mt-1 text-[20px] font-bold leading-none text-green">{est ? fmtUsd(est.usd) : "—"}</dd>
              <dd className="mono mt-1 text-[10.5px] text-ink-3">
                {est ? `on ${fmtUsd(amount, 0)} · ${est.daily ? "next 24h" : "this window"}` : "pick a deposit size"}
              </dd>
            </>
          )}
        </div>
        <div>
          <dt className="label">Touch price</dt>
          <dd className="mono mt-1 text-[20px] font-bold leading-none text-ink">{s ? fmtPct(s.price * 100, 1) : "—"}</dd>
          <dd className="mono mt-1 text-[10.5px] text-ink-3">{touched ? "pool quote · already touched" : "market-implied odds"}</dd>
        </div>
        <div>
          <dt className="label">Active policies</dt>
          <dd className="mono mt-1 text-[15px] font-medium">{stats.policies}</dd>
        </div>
        <div>
          <dt className="label">Your deposit</dt>
          <dd className="mono mt-1 text-[15px] font-medium">{lp ? fmtUsd(deposited) : "—"}</dd>
        </div>
      </dl>

      <div className="mt-4">
        <div className="flex items-center justify-between">
          <span className="label">Utilization</span>
          <span className="mono text-[11px] text-ink-2">
            {fmtUsd(stats.outstanding, 0)} sold · {depth != null ? fmtUsd(depth, 0) : "—"} depth
          </span>
        </div>
        <div className="mt-1.5 h-3 overflow-hidden rounded-full border-[1.5px] border-ink bg-bone" role="img" aria-label={`Utilization ${Math.round(util * 100)} percent`}>
          <div className="h-full bg-orange" style={{ width: `${Math.min(100, Math.max(0, util * 100))}%` }} />
        </div>
      </div>

      <div className="mt-auto flex gap-2 pt-5">
        <button
          type="button"
          className="key key-primary flex-1 py-3 text-[14px]"
          onClick={onDeposit}
          disabled={!ready || busy !== null || tooLate || amount <= 0 || amount > balance}
        >
          {isBusy("Deposit confirmed") ? "Depositing…" : `Deposit ${fmtUsd(amount, 0)} USDC`}
        </button>
        <button type="button" className="key key-outline px-4 py-3 text-[14px]" onClick={onWithdraw} disabled={!lp || busy !== null || left <= 0}>
          {isBusy("Withdrawn to wallet") ? "…" : "Withdraw"}
        </button>
      </div>
      {touched && (
        <p className="mt-2 text-[12.5px] leading-snug text-ink-2">
          This pool&apos;s barrier has been touched{m.touch?.simulated ? " (demo wick)" : ""}. It resolves YES at expiry and its collateral pays the
          policyholders, so the yield estimate no longer applies to a deposit made now.
        </p>
      )}
      {tooLate && <p className="mono mt-2 text-[10.5px] text-ink-3">Closing — too late to deposit.</p>}
      {amount > balance && !tooLate && <p className="mono mt-2 text-[10.5px] text-ink-3">Not enough mUSDC in the burner.</p>}
      {note && (
        <p className={`mt-2 text-[12.5px] ${note.kind === "ok" ? "text-green" : "text-red"}`}>
          {note.text} {note.sig && <TxLink href={solscanTx(note.sig)}>tx ↗</TxLink>}
        </p>
      )}
    </Card>
  );
}
