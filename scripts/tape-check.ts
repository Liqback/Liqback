/**
 * npx tsx scripts/tape-check.ts
 *
 * One live Wick Tape pass against Phoenix's public fills feed (read-only, no
 * key, the same code the keeper job runs, at most 80 requests), then an
 * independent recount of the raw pages it read. Writes nothing: no keeper
 * store, no files. Exit 0 when the budget held and the counts agree within 2%.
 */
import { TAPE_MAX_REQUESTS } from "../src/config/tape";
import { collectTape } from "../src/lib/tape/collect";
import { compareWithRecount, pagesInOrder, type Pages } from "./lib/tape-recount";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";

async function main() {
  const pages: Pages = [];
  const started = Date.now();
  const r = await collectTape({ baseUrl: PHOENIX_URL, nowMs: started, onPage: (asset, page) => pages.push({ asset, page }) });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (!r.ok) {
    console.log(`tape pass failed after ${r.requests} requests (${secs}s): ${r.error}`);
    process.exit(1);
  }
  const t = r.tape;
  console.log(`Wick Tape pass: ${t.requests} requests (budget ${TAPE_MAX_REQUESTS}) in ${secs}s`);
  console.log(`window ${new Date(t.windowStart * 1000).toISOString()} → ${new Date(t.windowEnd * 1000).toISOString()}`);
  const order = pagesInOrder(pages);
  const cmp = compareWithRecount(t, pages);
  for (const l of [...order.lines, ...cmp.lines]) console.log(`  ${l}`);
  console.log(`total ${t.total.fills} liquidation fills · ${t.total.txs} txs · $${t.total.notionalUsd.toFixed(2)}${t.total.complete ? "" : " · PARTIAL"}`);
  console.log("latest:");
  for (const row of t.latest.slice(0, 5)) {
    console.log(`  ${new Date(row.ts * 1000).toISOString()} ${row.asset} ${row.liquidated} liquidated ${row.baseQty} @ ${row.price.toFixed(2)} · $${row.notionalUsd.toFixed(2)} · ${row.fills} fill(s) · https://solscan.io/tx/${row.sig}`);
  }
  const ok = t.requests <= TAPE_MAX_REQUESTS && order.ok && cmp.ok;
  console.log(ok ? "TAPE CHECK GREEN" : "TAPE CHECK FAILED");
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error("tape-check failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
