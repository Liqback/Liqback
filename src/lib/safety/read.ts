/**
 * Proof of Solvency (F4): read the open pools' backing from devnet in a few
 * batched calls. Server only. Read-only: no transaction, no keypair needed.
 *
 *   1. the Market accounts (one getMultipleAccounts)
 *   2. every pool's YES mint, NO mint and vault (one getMultipleParsedAccounts per 99)
 *   3. the keeper's LP position in each pool (one getMultipleAccounts)
 *   4. only for a pool with other LPs: their positions (one getProgramAccounts each, capped)
 *
 * A pool whose accounts are missing or not what they should be is a failed read
 * (the ledger shows it as UNKNOWN), never a zero.
 */
import { PublicKey, type Connection } from "@solana/web3.js";
import type { LpPositionAccount, MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { fetchMarkets } from "../pmamm-kit/pm-amm-helpers";
import type { PoolChain, PoolRead } from "./ledger";

/** Offset of `LpPosition.market`: 8-byte discriminator + 32-byte owner. */
const LP_MARKET_OFFSET = 40;
const CHUNK = 99;

type Parsed = Awaited<ReturnType<Connection["getMultipleParsedAccounts"]>>["value"][number];
type ParsedInfo = { mint?: string; supply?: string; tokenAmount?: { amount?: string } };

const info = (a: Parsed | undefined): ParsedInfo | null =>
  (a?.data as { parsed?: { info?: ParsedInfo } } | undefined)?.parsed?.info ?? null;

const big = (v: { toString(): string } | null | undefined): number => (v == null ? 0 : Number(v.toString()));

interface LpNs {
  lpPosition: {
    fetchMultiple(a: PublicKey[]): Promise<(LpPositionAccount | null)[]>;
    all(filters: { memcmp: { offset: number; bytes: string } }[]): Promise<{ account: LpPositionAccount }[]>;
  };
}

export async function readPools(
  connection: Connection,
  client: PmAmmClient,
  pdas: string[],
  keeper: string | null,
  opts: { usdcMint: string; maxLpScans: number },
): Promise<PoolRead[]> {
  if (pdas.length === 0) return [];
  const keys = pdas.map((p) => new PublicKey(p));
  const markets = await fetchMarkets(client, keys);

  const found = markets.map((m, i) => ({ i, m })).filter((x): x is { i: number; m: MarketAccount } => x.m != null);
  const tokenKeys = found.flatMap(({ m }) => [m.yesMint, m.noMint, m.vault]);
  const parsed: Parsed[] = [];
  for (let i = 0; i < tokenKeys.length; i += CHUNK) {
    parsed.push(...(await connection.getMultipleParsedAccounts(tokenKeys.slice(i, i + CHUNK), { commitment: "confirmed" })).value);
  }

  const ns = client.program.account as unknown as LpNs;
  const owner = keeper ? new PublicKey(keeper) : null;
  const keeperLps = owner ? await ns.lpPosition.fetchMultiple(found.map(({ i }) => client.lpPosition(keys[i], owner))) : found.map(() => null);

  let scans = 0;
  const out: PoolRead[] = pdas.map(() => ({ ok: false, error: "no Market account at this address" }));
  for (let k = 0; k < found.length; k++) {
    const { i, m } = found[k];
    const yes = info(parsed[3 * k]);
    const no = info(parsed[3 * k + 1]);
    const vault = info(parsed[3 * k + 2]);
    if (!yes?.supply || !no?.supply) {
      out[i] = { ok: false, error: "the YES or NO mint could not be read" };
      continue;
    }
    if (!vault?.tokenAmount?.amount || vault.mint !== opts.usdcMint) {
      out[i] = { ok: false, error: "the vault is not an mUSDC token account" };
      continue;
    }
    const total = big(m.totalLpShares);
    const mine = keeperLps[k];
    const myShares = big(mine?.shares);
    const keeperDepositRaw = myShares > 0 ? big(mine?.collateralDeposited) : 0;
    let lpDepositRaw: number | null = keeperDepositRaw;
    if (total > myShares) {
      // Another LP is in this pool (Earn Yield): add up every position still holding shares.
      if (scans >= opts.maxLpScans) lpDepositRaw = null;
      else {
        scans++;
        try {
          const all = await ns.lpPosition.all([{ memcmp: { offset: LP_MARKET_OFFSET, bytes: keys[i].toBase58() } }]);
          lpDepositRaw = all.reduce((s, p) => s + (big(p.account.shares) > 0 ? big(p.account.collateralDeposited) : 0), 0);
        } catch {
          lpDepositRaw = null;
        }
      }
    }
    const chain: PoolChain = {
      vault: m.vault.toBase58(),
      yesMint: m.yesMint.toBase58(),
      noMint: m.noMint.toBase58(),
      vaultRaw: Number(vault.tokenAmount.amount),
      yesSupplyRaw: Number(yes.supply),
      noSupplyRaw: Number(no.supply),
      resolved: m.resolved,
      lpDepositRaw,
      lpPulled: total === 0,
      keeperDepositRaw,
      keeperShareFrac: total > 0 ? Math.min(1, myShares / total) : 0,
    };
    out[i] = { ok: true, chain };
  }
  return out;
}
