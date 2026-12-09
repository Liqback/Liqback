/**
 * "Try a real trader", the discovery side: how the list in src/config/real-traders.ts is found.
 * Pure: scripts/find-real-traders.ts makes the requests.
 *
 * Phoenix's public API has no list of traders, and a fill row names no trader: it carries the
 * transaction's signature. The transaction itself is public on Solana mainnet, and the account that
 * signed a Phoenix order is the trader's authority. So: recent fills → their transactions' signers →
 * each signer's Phoenix state, read like any pasted wallet → the ones holding an open SOL, BTC or
 * ETH perp with a real liquidation price, by the page's own rule (liqTier). Nothing is made up: an
 * account is listed only because Phoenix answered with that position at the read time in the header.
 */
import { LIQUIDATION_INSTRUCTION } from "../../config/tape";
import type { FillsPage } from "../tape/tape";
import type { PerpPosition, Side, Sym } from "../types";
import { isSolanaAddress } from "./guards";
import { liqTier, pickRealTrader } from "./real-trader";

/** A Solana transaction signature: 64 bytes in base58. Nothing else is ever sent to an RPC as one. */
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;

/**
 * The distinct transaction signatures on a fills page, newest first. A liquidation fill is left
 * out: its transaction is signed by the liquidator, and the liquidated account is flat anyway.
 */
export function fillSignatures(page: FillsPage): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const f of Array.isArray(page?.data) ? page.data : []) {
    const sig = f?.transactionSignature;
    if (typeof sig !== "string" || !SIGNATURE.test(sig) || seen.has(sig)) continue;
    if (f.instructionType === LIQUIDATION_INSTRUCTION) continue;
    seen.add(sig);
    out.push(sig);
  }
  return out;
}

/** One from each list in turn, duplicates dropped: no one market uses up the lookups. */
export function interleave(lists: string[][]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const longest = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < longest; i++) {
    for (const l of lists) {
      const x = l[i];
      if (x === undefined || seen.has(x)) continue;
      seen.add(x);
      out.push(x);
    }
  }
  return out;
}

/**
 * The accounts that signed a transaction, from Solana's `getTransaction` result (`encoding: "json"`):
 * the first `numRequiredSignatures` account keys. Empty for anything that is not that shape.
 */
export function txSigners(result: unknown): string[] {
  const msg = (result as { transaction?: { message?: { accountKeys?: unknown; header?: { numRequiredSignatures?: unknown } } } } | null)
    ?.transaction?.message;
  const keys = msg?.accountKeys;
  const n = Number(msg?.header?.numRequiredSignatures);
  if (!Array.isArray(keys) || !Number.isInteger(n) || n < 1) return [];
  return keys.slice(0, n).filter((k): k is string => typeof k === "string" && isSolanaAddress(k));
}

/** One account that qualifies, described by the position the page would open on it. */
export interface Candidate {
  authority: string;
  tier: 1 | 2;
  symbol: Sym;
  side: Side;
  liqPrice: number;
  distancePct: number;
  /** Positions open on the same collateral, this one included; 1 means isolated. */
  shared: number;
  /** Other positions on the account that also have a real liquidation price. */
  alsoQualifying: number;
  /** The margin behind the position, USD. */
  collateralUsd: number;
  /** Which of the account's subaccounts holds it (its place in Phoenix's list). */
  subaccount: number;
  /** When Phoenix says the position was opened (ISO), once asked; null when it did not say. */
  openedAt?: string | null;
}

/**
 * The account as a candidate, or null when none of its positions has a real liquidation price, or when
 * every one is under the margin cover needs (tier 3): the list holds only accounts cover can be bought on.
 */
export function candidateOf(authority: string, positions: PerpPosition[]): Candidate | null {
  const pick = pickRealTrader([{ authority, positions }]);
  if (!pick || pick.tier === 3) return null;
  const p = positions.find((x) => x.id === pick.positionId);
  if (!p || p.liqPrice == null || p.distanceToLiqPct == null) return null;
  // A live position's id is `<authority>:<subaccount>:<symbol>` (parseTraderState).
  const sub = Number(p.id.split(":")[1]);
  return {
    authority,
    tier: pick.tier as 1 | 2,
    symbol: p.symbol,
    side: p.side,
    liqPrice: p.liqPrice,
    distancePct: p.distanceToLiqPct,
    shared: p.marginShared ?? 1,
    alsoQualifying: positions.filter((x) => x.id !== p.id && liqTier(x) !== 0 && liqTier(x) !== 3).length,
    collateralUsd: Number.isFinite(p.collateralUsd) ? p.collateralUsd : 0,
    subaccount: Number.isInteger(sub) ? sub : 0,
  };
}

/**
 * When the candidate's position was opened, from Phoenix's `GET /v1/users/<authority>/positions`
 * (`status=open`): the open row for the same market, side and subaccount. Null when there is none.
 */
export function openedAtOf(page: unknown, c: Pick<Candidate, "symbol" | "side" | "subaccount">): string | null {
  const rows = (page as { data?: unknown } | null)?.data;
  if (!Array.isArray(rows)) return null;
  for (const r of rows as { marketSymbol?: unknown; side?: unknown; status?: unknown; subaccountIndex?: unknown; openedAt?: unknown }[]) {
    if (r?.status !== "open" || r.marketSymbol !== c.symbol || r.side !== c.side || r.subaccountIndex !== c.subaccount) continue;
    if (typeof r.openedAt === "string" && Number.isFinite(Date.parse(r.openedAt))) return r.openedAt;
  }
  return null;
}

/** A position this close to its liquidation price may be gone within minutes: it goes to the back of its group. */
export const NEARLY_GONE_PCT = 1.5;
/** A position open this long is taken as held, not traded in and out: it leads the backstop. */
export const HELD_HOURS = 24;
/** Margin under this is dust: a real position, but it goes behind every position worth showing. */
export const DUST_MARGIN_USD = 25;

/**
 * The list's order, in two parts.
 *
 * First, liquidation within reach of cover (tier 1): isolated positions before ones on shared
 * collateral; in each, one from every asset and side in turn (so the top of the list is not all one
 * market), the larger margin first (a position worth showing, and less likely a passing scalp), with
 * a position under NEARLY_GONE_PCT from its line behind the others of its group. At most `tier1Max` of them, so the walk reaches the second part in good time.
 *
 * Then the backstop (tier 2: a real liquidation price, further away), ordered by how likely the
 * position is to still be there tomorrow: open for more than HELD_HOURS first, then the ones whose
 * age Phoenix did not give or that are newer, then dust (margin under DUST_MARGIN_USD, whatever its
 * age); in each, the larger margin first.
 */
export function orderCandidates(cands: Candidate[], nowMs: number, tier1Max = Infinity): Candidate[] {
  const tier1: Candidate[] = [];
  for (const isolated of [true, false]) {
    const groups = new Map<string, Candidate[]>();
    for (const c of cands) {
      if (c.tier !== 1 || (c.shared <= 1) !== isolated) continue;
      const key = `${c.symbol}:${c.side}`;
      groups.set(key, [...(groups.get(key) ?? []), c]);
    }
    const gone = (c: Candidate) => Number(c.distancePct < NEARLY_GONE_PCT);
    const order = (a: Candidate, b: Candidate) =>
      gone(a) - gone(b) || b.collateralUsd - a.collateralUsd || a.distancePct - b.distancePct || a.authority.localeCompare(b.authority);
    const lists = [...groups.keys()].sort().map((k) => groups.get(k)!.sort(order));
    const longest = Math.max(0, ...lists.map((l) => l.length));
    for (let i = 0; i < longest; i++) for (const l of lists) if (l[i]) tier1.push(l[i]);
  }
  const held = (c: Candidate) => {
    const at = c.openedAt ? Date.parse(c.openedAt) : NaN;
    return Number.isFinite(at) && nowMs - at >= HELD_HOURS * 3_600_000;
  };
  const group = (c: Candidate) => (c.collateralUsd < DUST_MARGIN_USD ? 2 : held(c) ? 0 : 1);
  const tier2 = cands
    .filter((c) => c.tier === 2)
    .sort((a, b) => group(a) - group(b) || b.collateralUsd - a.collateralUsd || a.authority.localeCompare(b.authority));
  return [...tier1.slice(0, tier1Max), ...tier2];
}

const price = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: n >= 10_000 ? 0 : n >= 1000 ? 1 : 2 });
const pct = (n: number) => (n < 10 ? n.toFixed(1) : n.toFixed(0));
const COUNT_WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
const count = (n: number) => COUNT_WORDS[n] ?? String(n);

/** The comment above one account in the list. */
export function describeCandidate(c: Candidate): string {
  const others = c.shared - 1;
  const what =
    others <= 0
      ? `isolated ${c.symbol} ${c.side}`
      : `${c.symbol} ${c.side} sharing collateral with ${count(others)} other position${others === 1 ? "" : "s"}`;
  const margin = c.collateralUsd > 0 ? `, margin $${price(Math.round(c.collateralUsd))}` : "";
  const opened = c.openedAt ? `, open since ${c.openedAt.slice(0, 10)}` : "";
  const more = c.alsoQualifying > 0 ? `; ${count(c.alsoQualifying)} more with a liquidation price` : "";
  return `${what}, liquidation ${price(c.liqPrice)} (${pct(c.distancePct)}% away)${margin}${opened}${more}`;
}

export interface ListFileInput {
  /** e.g. "2026-12-07 ~22:10 CST" */
  readAt: string;
  marks: Record<Sym, number>;
  /** Already in list order (orderCandidates). */
  candidates: Candidate[];
  /** The e2e fixture account, always last, with its own comment. */
  fixture: { authority: string; comment: string };
}

/** The whole of src/config/real-traders.ts for these accounts, ready to paste or write. */
export function formatListFile(i: ListFileInput): string {
  const day = i.readAt.slice(0, 10);
  const t1 = i.candidates.filter((c) => c.tier === 1 && c.authority !== i.fixture.authority);
  const t2 = i.candidates.filter((c) => c.tier === 2 && c.authority !== i.fixture.authority);
  const rows = (cs: Candidate[]) => cs.flatMap((c) => [`  // ${describeCandidate(c)}`, `  "${c.authority}",`]);
  return [
    "/**",
    ' * "Try a real trader": public Phoenix mainnet accounts the judge path reads, read-only, when a',
    " * visitor has no perp of their own. Found by `npx tsx scripts/find-real-traders.ts` (the signers of",
    ` * recent Phoenix fills, each then read through the Phoenix \`trader/state\` API) on ${day} because`,
    " * each then held an open SOL, BTC or ETH perp with a real liquidation price. Nothing here is a",
    " * position: the page reads the accounts live, in this order, and takes the first one whose position",
    " * has a real liquidation price (Phoenix's `-1` means \"no boundary\" and does not count). Positions",
    " * close and get liquidated, so the list is long and is found again with the same command; when none",
    " * is open the page says so and stays on the simulated position. It never invents one.",
    " *",
    ` * Recorded ${i.readAt} (marks SOL ${price(i.marks.SOL)}, BTC ${price(i.marks.BTC)}, ETH ${price(i.marks.ETH)}):`,
    ` * ${t1.length} with liquidation within 15% of the mark, ${t2.length} further away, and the e2e fixture.`,
    " */",
    "export const REAL_TRADERS: readonly string[] = [",
    ...(t1.length ? ["  // Liquidation within 15% of the mark when read: cover can be priced at the liquidation line.", ...rows(t1)] : []),
    ...(t2.length
      ? ["  // The backstop. Liquidation further than 15% away when read (price-move cover); longest held and largest margin first.", ...rows(t2)]
      : []),
    `  // ${i.fixture.comment}`,
    `  "${i.fixture.authority}",`,
    "];",
    "",
  ].join("\n");
}
