/**
 * npx tsx scripts/smoke-replay.ts [--base-url=https://airbag-seven.vercel.app]
 *
 * F1 Airbag Replay against the LIVE Phoenix API (mainnet, read-only, no key, nothing stubbed):
 *   - the raw shapes of GET /v1/users/{w}/positions (traderPdaIndex=0, status=closed) and
 *     GET /v1/users/{w}/liquidation-history for each example wallet
 *   - the same reader and model the site uses: liquidated rows, the ±120 s fill match, the strike side
 *   - an address Phoenix has never seen answers "User not found" and reads as no account
 *   - with --base-url, the site's own GET /api/replay for the first example
 *
 * Gentle on Phoenix: one request at a time, a pause between them, about 12 requests in all.
 * Exits non-zero on any shape mismatch.
 */
import { REPLAY_EXAMPLES } from "../src/config/replayExamples";
import { REPLAY_FETCH } from "../src/config/replay";
import {
  fetchLiquidatedPositions,
  fetchLiquidationEvents,
  phoenixGetJson,
  type PhoenixGetter,
} from "../src/lib/phoenix/history";
import { buildReplay } from "../src/lib/replay/service";

const PAUSE_MS = 700;
const failures: string[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function check(cond: unknown, what: string) {
  if (!cond) failures.push(what);
  console.log(`  ${cond ? "ok  " : "FAIL"} ${what}`);
}

/** Every Phoenix read goes through here: logged, spaced out, and its raw body kept for the shape checks. */
const raw: { path: string; body: unknown }[] = [];
const gentle: PhoenixGetter = async (p) => {
  await sleep(PAUSE_MS);
  const body = await phoenixGetJson(p);
  raw.push({ path: p, body });
  return body;
};

const isStr = (v: unknown) => typeof v === "string";
const isNumStr = (v: unknown) => typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v));

function checkPositionsShape(body: unknown, label: string) {
  const b = body as { data?: unknown; hasMore?: unknown; nextCursor?: unknown };
  check(Array.isArray(b?.data), `${label}: positions page has a data array`);
  check(typeof b?.hasMore === "boolean", `${label}: positions page has hasMore`);
  if (b?.hasMore) check(isStr(b.nextCursor), `${label}: hasMore comes with a nextCursor`);
  const rows = (Array.isArray(b?.data) ? b.data : []) as Record<string, unknown>[];
  const liq = rows.filter((r) => r.closeReason === "liquidated");
  for (const r of liq.slice(0, 3)) {
    const id = String(r.positionId);
    check(isStr(r.marketSymbol) && (r.side === "long" || r.side === "short"), `${label} ${id}: marketSymbol + position side long/short`);
    check(isNumStr(r.avgEntryPrice) && isNumStr(r.avgExitPrice) && isNumStr(r.entrySize) && isNumStr(r.netPnl), `${label} ${id}: prices, size, netPnl are numeric strings`);
    check(Number.isFinite(Date.parse(String(r.openedAt))) && Number.isFinite(Date.parse(String(r.closedAt))), `${label} ${id}: openedAt/closedAt are timestamps`);
  }
}

function checkEventsShape(body: unknown, label: string) {
  const b = body as { data?: unknown };
  check(Array.isArray(b?.data), `${label}: liquidation-history has a data array`);
  for (const e of ((Array.isArray(b?.data) ? b.data : []) as Record<string, unknown>[]).slice(0, 3)) {
    check(isStr(e.symbol) && typeof e.timestamp === "number" && isStr(e.signature), `${label}: fill has symbol, numeric timestamp (s), signature`);
    check(isNumStr(e.price) && isNumStr(e.size), `${label}: fill price and size are numeric strings`);
  }
}

async function main() {
  console.log(`Replay smoke: ${REPLAY_EXAMPLES.length} example wallets, live Phoenix API, ${new Date().toISOString()}`);

  for (const x of REPLAY_EXAMPLES) {
    const tag = `${x.wallet.slice(0, 4)}…${x.wallet.slice(-4)}`;
    console.log(`\n${tag}`);
    const from = raw.length;
    const positions = await fetchLiquidatedPositions(x.wallet, { get: gentle, pauseMs: PAUSE_MS });
    check(positions.ok, `${tag}: closed positions read`);
    if (!positions.ok) continue;
    check(positions.pagesRead <= REPLAY_FETCH.maxPages, `${tag}: at most ${REPLAY_FETCH.maxPages} pages (${positions.pagesRead} read)`);
    check(raw[from]?.path.includes("traderPdaIndex=0"), `${tag}: asked with traderPdaIndex=0`);
    checkPositionsShape(raw[from]?.body, tag);
    const events = positions.positions.length ? await fetchLiquidationEvents(x.wallet, { get: gentle }) : null;
    if (events) {
      check(events.ok, `${tag}: liquidation-history read`);
      checkEventsShape(raw[raw.length - 1]?.body, tag);
    }
    const r = buildReplay(x.wallet, positions, events, Date.now());
    const matched = r.rows.filter((row) => row.txSignature).length;
    console.log(
      `  ${positions.scannedPositions} closed checked, ${r.rows.length} liquidated (${r.rows.map((row) => `${row.symbol} ${row.side}`).join(", ") || "none"}); ` +
        `fills matched ${matched}/${r.rows.length}; lost $${r.totals.lossUsdc.toFixed(2)}, pays up to $${r.totals.payoutUsdc.toFixed(2)}, ` +
        `modelled rolling 1h $${r.totals.rollingCostUsdc.toFixed(2)}, single 24h $${r.totals.singleCostUsdc.toFixed(2)}`,
    );
    for (const row of r.rows) {
      check(row.side === "short" ? row.strike < row.liqPrice : row.strike > row.liqPrice, `${tag} ${row.positionId}: ${row.side} strike on the safe side of the fill`);
    }
    if (r.rows.length === 0) console.log("  (no liquidations left in Phoenix's history for this example)");
  }

  console.log("\nNever-seen address (wrapped-SOL mint)");
  const none = await fetchLiquidatedPositions("So11111111111111111111111111111111111111112", { get: gentle });
  check(none.ok && none.noAccount, `"User not found" reads as no account, not an error`);

  const base = process.argv.find((a) => a.startsWith("--base-url="))?.slice("--base-url=".length);
  if (base) {
    console.log(`\nSite: ${base}/api/replay`);
    await sleep(PAUSE_MS);
    const res = await fetch(`${base.replace(/\/$/, "")}/api/replay?wallet=${REPLAY_EXAMPLES[0].wallet}`, { cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { ok?: boolean; rows?: unknown[]; totals?: unknown } | null;
    check(res.status === 200 && body?.ok === true && Array.isArray(body.rows) && body.totals != null, `/api/replay answers rows and totals (HTTP ${res.status})`);
  }

  console.log(`\n${raw.length} Phoenix requests. ${failures.length ? `${failures.length} FAILED:\n  - ${failures.join("\n  - ")}` : "All shape checks passed."}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error("smoke-replay crashed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
