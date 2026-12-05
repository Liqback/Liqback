/**
 * An independent recount of a Wick Tape pass, from the raw pages it read.
 * Deliberately plain: it shares no code with src/lib/tape, so a bug there
 * shows up as a mismatch here. Used by scripts/tape-check.ts and the smoke run.
 */
import type { FillsPage, TapeSnapshot } from "../../src/lib/tape/tape";

export type Pages = { asset: "SOL" | "BTC" | "ETH"; page: FillsPage }[];

export function recount(pages: Pages, windowStart: number, windowEnd: number) {
  const out: Record<string, { fills: number; notionalUsd: number; sigs: Set<string> }> = {};
  for (const { asset, page } of pages) {
    const a = (out[asset] ??= { fills: 0, notionalUsd: 0, sigs: new Set() });
    for (const r of page.data) {
      if (r.instructionType !== "LiquidateViaMarketOrder") continue;
      const t = new Date(r.timestamp).getTime() / 1000;
      if (!(t >= windowStart && t < windowEnd)) continue;
      a.fills += 1;
      a.notionalUsd += Math.abs(parseFloat(r.quoteQty));
      a.sigs.add(r.transactionSignature);
    }
  }
  return out;
}

/** Each asset's count and notional against the recount: [ok, one line per asset]. Within 2% passes (it should be exact). */
export function compareWithRecount(tape: TapeSnapshot, pages: Pages): { ok: boolean; lines: string[] } {
  const rc = recount(pages, tape.windowStart, tape.windowEnd);
  const lines: string[] = [];
  let ok = true;
  for (const s of ["SOL", "BTC", "ETH"] as const) {
    const mine = tape.byAsset[s];
    const theirs = rc[s] ?? { fills: 0, notionalUsd: 0, sigs: new Set() };
    const fillsOff = theirs.fills === 0 ? mine.fills : Math.abs(mine.fills - theirs.fills) / theirs.fills;
    const usdOff = theirs.notionalUsd === 0 ? mine.notionalUsd : Math.abs(mine.notionalUsd - theirs.notionalUsd) / theirs.notionalUsd;
    const good = fillsOff <= 0.02 && usdOff <= 0.02 && mine.txs === theirs.sigs.size;
    ok &&= good;
    lines.push(
      `${good ? "ok " : "BAD"} ${s}: tape ${mine.fills} fills / ${mine.txs} txs / $${mine.notionalUsd.toFixed(2)} · recount ${theirs.fills} / ${theirs.sigs.size} / $${theirs.notionalUsd.toFixed(2)} · ${mine.pages} pages${mine.complete ? "" : " · PARTIAL"}`,
    );
  }
  return { ok, lines };
}

/** Pages of one asset run newest → oldest and do not overlap (what the cursor paging relies on). */
export function pagesInOrder(pages: Pages): { ok: boolean; lines: string[] } {
  const lines: string[] = [];
  let ok = true;
  for (const s of ["SOL", "BTC", "ETH"] as const) {
    const mine = pages.filter((p) => p.asset === s);
    let prevOldest = Infinity;
    let sorted = true;
    let overlap = false;
    for (const { page } of mine) {
      const ts = page.data.map((r) => new Date(r.timestamp).getTime());
      for (let i = 1; i < ts.length; i++) if (ts[i] > ts[i - 1]) sorted = false;
      if (ts.length && ts[0] > prevOldest) overlap = true;
      if (ts.length) prevOldest = ts[ts.length - 1];
    }
    ok &&= sorted && !overlap;
    const first = mine[0]?.page.data[0]?.timestamp ?? "-";
    const last = mine.at(-1)?.page.data.at(-1)?.timestamp ?? "-";
    lines.push(`${sorted && !overlap ? "ok " : "BAD"} ${s}: ${mine.length} pages, ${first} → ${last}${sorted ? "" : " · NOT newest-first"}${overlap ? " · pages overlap" : ""}`);
  }
  return { ok, lines };
}
