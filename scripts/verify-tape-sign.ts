/**
 * npx tsx scripts/verify-tape-sign.ts [wallet ...]
 *
 * Checks the Wick Tape's sign rule (`baseQty > 0` on a liquidation fill = a
 * SHORT was liquidated) against Phoenix's own record of the position:
 *
 *   1. GET /v1/users/{wallet}/positions?traderPdaIndex=0&status=closed   → liquidated positions and their `side`
 *   2. GET /v1/users/{wallet}/liquidation-history                         → each liquidation's transaction signature
 *   3. GET /v1/trades/{SYM}/fills around that time                        → the fill rows of that transaction
 *
 * and compares the side the tape would print with `positions[].side`.
 * Read-only, keyless, about 3 requests per wallet plus one per liquidation,
 * one second apart. Exit 0 when at least 3 liquidations were checked and all agree.
 */
import { fillAsset, liquidatedSide, type FillsPage } from "../src/lib/tape/tape";
import { LIQUIDATION_INSTRUCTION } from "../src/config/tape";
import { phoenixGet } from "../src/lib/adapters/phoenix";

const PHOENIX_URL = process.env.NEXT_PUBLIC_PHOENIX_API_URL || "https://perp-api.phoenix.trade";
/** Public mainnet wallets with SOL and BTC liquidations on Dec 5, 2026 (DIFFERENTIATORS.md F1). */
const DEFAULT_WALLETS = ["HUByawMPk8FE8etvmHZUQgiYzvyEd6ibfz8JxsCjT1WU", "FqyPPkAgcbkeX1PVdMSzPbHeMUF6CYyzTViUnum296DF"];
const MATCH_SECS = 120;
const MAX_PER_WALLET = 3;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let requests = 0;
async function get<T>(path: string): Promise<T> {
  if (requests > 0) await sleep(1000);
  requests += 1;
  return phoenixGet<T>(PHOENIX_URL, path, 15_000);
}

/** ISO string, unix ms or unix seconds → unix seconds. */
function secs(v: unknown): number {
  if (typeof v === "number") return v > 1e12 ? v / 1000 : v;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n > 1e12 ? n / 1000 : n;
    return Date.parse(v) / 1000;
  }
  return NaN;
}

type Obj = Record<string, unknown>;
const rows = (x: unknown): Obj[] => {
  if (Array.isArray(x)) return x as Obj[];
  const o = x as Obj | null;
  for (const k of ["data", "items", "positions", "events", "history"]) if (o && Array.isArray(o[k])) return o[k] as Obj[];
  return [];
};
const str = (o: Obj, ...keys: string[]): string | undefined => {
  for (const k of keys) if (typeof o[k] === "string") return o[k] as string;
  return undefined;
};
const short = (s: string) => `${s.slice(0, 6)}…${s.slice(-4)}`;
const cst = (t: number) => new Date(t * 1000).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

async function main() {
  const wallets = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  const list = wallets.length ? wallets : DEFAULT_WALLETS;
  let checked = 0;
  let agree = 0;
  console.log("Wick Tape sign rule: baseQty > 0 on a liquidation fill means a SHORT was liquidated.\n");

  for (const wallet of list) {
    const positions = rows(await get(`/v1/users/${wallet}/positions?traderPdaIndex=0&status=closed&limit=50`)).filter(
      (p) => str(p, "closeReason") === "liquidated",
    );
    const events = rows(await get(`/v1/users/${wallet}/liquidation-history?limit=50`));
    console.log(`${short(wallet)}: ${positions.length} liquidated position(s), ${events.length} liquidation event(s)`);

    let done = 0;
    for (const p of positions) {
      if (done >= MAX_PER_WALLET) break;
      const asset = fillAsset(str(p, "marketSymbol", "symbol"));
      const side = str(p, "side")?.toLowerCase();
      const closedAt = secs(p.closedAt);
      if (!asset || (side !== "long" && side !== "short") || !Number.isFinite(closedAt)) continue;
      const ev = events
        .filter((e) => fillAsset(str(e, "symbol", "marketSymbol")) === asset)
        .map((e) => ({ e, dt: Math.abs(secs(e.timestamp) - closedAt) }))
        .filter((x) => x.dt <= MATCH_SECS)
        .sort((a, b) => a.dt - b.dt)[0]?.e;
      const sig = ev ? str(ev, "signature", "transactionSignature") : undefined;
      if (!ev || !sig) {
        console.log(`  ${asset} ${side} closed ${cst(closedAt)}: no liquidation event within ${MATCH_SECS}s, skipped`);
        continue;
      }
      const t = secs(ev.timestamp);
      const page = await get<FillsPage>(
        `/v1/trades/${asset}/fills?limit=1000&startTime=${Math.floor((t - 90) * 1000)}&endTime=${Math.ceil((t + 90) * 1000)}`,
      );
      const fills = page.data.filter((f) => f.transactionSignature === sig && f.instructionType === LIQUIDATION_INSTRUCTION);
      if (fills.length === 0) {
        console.log(`  ${asset} ${side} closed ${cst(closedAt)}: tx ${short(sig)} not in the fills feed, skipped`);
        continue;
      }
      const sides = [...new Set(fills.map((f) => liquidatedSide(Number(f.baseQty))))];
      const ok = sides.length === 1 && sides[0] === side;
      checked += 1;
      done += 1;
      if (ok) agree += 1;
      console.log(
        `  ${ok ? "AGREE   " : "DISAGREE"} ${asset} position side=${side} · ${fills.length} fill(s) baseQty ${fills.map((f) => f.baseQty).join(", ")} → tape says ${sides.join("/")} liquidated · ${cst(t)} · https://solscan.io/tx/${sig}`,
      );
    }
  }

  console.log(`\n${agree}/${checked} liquidations agree · ${requests} Phoenix requests`);
  const pass = checked >= 3 && agree === checked;
  console.log(pass ? "SIGN RULE VERIFIED" : "SIGN RULE NOT VERIFIED");
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error("verify-tape-sign failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
