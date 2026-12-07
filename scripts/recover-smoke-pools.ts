/**
 * Settles the pools a smoke run left behind: resolves each expired, unresolved pool in that run's store
 * and takes the test keeper's seed back out of it, through the keeper's own code (nothing here sends a
 * resolve or a claim of its own).
 *
 *   npx tsx scripts/recover-smoke-pools.ts .data/e2e/smoke-<run>.keeper-store.json [--dry-run]
 *
 * Why: every smoke run keeps its pools in a store of its own (scripts/smoke-devnet.ts), and nothing ticks
 * that store once the run ends. A run that stops after it has opened its pool leaves the seed there (Dec 7,
 * ~00:05 CST: train 2's smoke stopped at step 4, when Predict's faucet hit its daily cap, with 5,000 mUSDC
 * of the test keeper's seed in ABG:SOL:DN:59.5300:1796623561:D).
 *
 * For each pool that store opened (keeper/scope.ts `openedHere`):
 *   - expired and unresolved: keeper/resolver.ts `resolveIfDue`, the call a keeper tick makes. YES from a
 *     touch receipt or a touch in Phoenix's mark candles; NO only with every minute of the window covered;
 *     anything less holds the pool and the script says why (it never forces a side);
 *   - resolved and not recycled yet: keeper/recycle.ts `recycleSeed`, the tick's recycle step. It withdraws
 *     the keeper's liquidity, claims residuals and winnings, and records the pool as recycled only once the
 *     chain shows the keeper holds nothing there.
 * It prints each pool's id, its outcome, the mUSDC that came back to the test keeper (summed from the
 * recycle transactions' own token-balance changes, so another transfer at the same time cannot count) and
 * every signature. The store file is updated as a keeper's would be, so a second run picks up where the
 * first stopped.
 *
 * Guards:
 *   - it signs as the test keeper only (scripts/lib/test-keeper.ts `testKeeperEnv`, which refuses the live
 *     keeper's key), never with the production key `.env.local` holds;
 *   - it takes only a smoke store in the test keeper's own folder (.data/e2e/smoke-<run>.keeper-store.json),
 *     never the e2e keeper's store or a `smoke:final` store (those sit elsewhere);
 *   - it is kept to that store's own pools (keepToOwnPools), adopts nothing from chain, and leaves alone any
 *     pool whose on-chain authority is not the test keeper;
 *   - it holds that store's tick lease (keeper/lease.ts) while it works, and refuses if another process does.
 * It prints no key and no RPC URL. Run it with no e2e or smoke run going: they spend from the same wallet.
 * --dry-run reads the chain and reports what it would do; it sends nothing and writes nothing.
 */
import "../keeper/load-env";
import fs from "node:fs";
import path from "node:path";
import { PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { ClaimResult, RecycleChain } from "../keeper/recycle-chain";
import type { StoredMarket } from "../keeper/store";
import { LIVE_KEEPER, TEST_KEEPER_STORE, testKeeper, testKeeperEnv } from "./lib/test-keeper";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const redact = (s: string): string => s.replace(/https?:\/\/\S+/gi, "[url]");
const errText = (e: unknown): string => redact(e instanceof Error && e.message ? e.message : String(e)).slice(0, 300);
const nowSecs = () => Math.floor(Date.now() / 1000);
const cst = (ts: number) =>
  new Date(ts * 1000).toLocaleString("en-US", { timeZone: "America/Chicago", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }) + " CST";

/** Resolve attempts per pool; a held pool is read again RESOLVE_RECHECK_SECS later, as a tick would. */
const RESOLVE_ATTEMPTS = 3;
/** Recycle attempts per pool, this far apart (a keeper tick backs off 1, 2, 4 … minutes). */
const RECYCLE_ATTEMPTS = 3;
const RECYCLE_PAUSE_MS = 30_000;

/** The smoke store named on the command line, checked to be one of the test keeper's smoke stores. */
function smokeStore(arg: string | undefined): string {
  if (!arg) throw new Error("usage: npx tsx scripts/recover-smoke-pools.ts .data/e2e/smoke-<run>.keeper-store.json [--dry-run]");
  const file = path.resolve(arg);
  if (!/^smoke-\d+\.keeper-store\.json$/.test(path.basename(file))) {
    throw new Error(`${path.basename(file)} is not a smoke run's store (smoke-<run>.keeper-store.json); refusing`);
  }
  if (!fs.existsSync(file)) throw new Error(`${arg} does not exist`);
  // .data/e2e is a link to the main clone's folder in every worktree: compare where both really are.
  const real = (p: string) => {
    const r = fs.realpathSync.native(p);
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  if (real(path.dirname(file)) !== real(path.dirname(TEST_KEEPER_STORE))) {
    throw new Error(`${arg} is not in the test keeper's folder (${path.relative(process.cwd(), path.dirname(TEST_KEEPER_STORE))}); refusing`);
  }
  // keeper/store.ts starts an empty store when it cannot read the file, and would write that back.
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${path.basename(file)} cannot be read as a keeper store (${errText(e)}); refusing`);
  }
  const markets = (parsed as { markets?: unknown } | null)?.markets;
  if (!markets || typeof markets !== "object") throw new Error(`${path.basename(file)} holds no pools; refusing`);
  return file;
}

/** The live recycle I/O, noting the signature of every transaction it sends (simulations send nothing). */
function noting(io: RecycleChain, sent: { what: string; sig: string }[]): RecycleChain {
  const note =
    (what: string) =>
    (r: ClaimResult): ClaimResult => {
      if (r.ok && r.sig) sent.push({ what, sig: r.sig });
      return r;
    };
  const pass = (r: ClaimResult) => r;
  return {
    ...io,
    burn: (pda, side, amount) => io.burn(pda, side, amount).then(note(`burn unbacked ${side.toUpperCase()}`)),
    withdrawAll: (pda, lp, simulate) => io.withdrawAll(pda, lp, simulate).then(simulate ? pass : note("withdraw liquidity")),
    claimResiduals: (pda, simulate) => io.claimResiduals(pda, simulate).then(simulate ? pass : note("claim residuals")),
    claimWinnings: (pda, simulate) => io.claimWinnings(pda, simulate).then(simulate ? pass : note("claim winnings")),
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--dry-run");
  if (unknown.length) throw new Error(`unknown option ${unknown.join(" ")}`);
  const storeFile = smokeStore(args.filter((a) => !a.startsWith("--"))[0]);

  const kp = testKeeper();
  if (!kp) throw new Error("there is no test keeper yet (the e2e suite makes it on its first run)");
  const me = kp.publicKey.toBase58();
  if (me === LIVE_KEEPER) throw new Error("the test keeper's key is the live keeper's; refusing");
  // The test keeper's environment (it refuses the live keeper's key), on the smoke run's store, set before
  // any keeper module reads it.
  Object.assign(process.env, testKeeperEnv(kp), { KEEPER_STORE_PATH: storeFile });
  const { keeperEnv } = await import("../keeper/env");
  const env = keeperEnv();
  if (env.keypair?.publicKey.toBase58() !== me) throw new Error("this would not sign as the test keeper; refusing");
  if (path.resolve(env.storePath) !== storeFile) throw new Error("the keeper's environment does not point at this store; refusing");

  const { keepToOwnPools, openedHere } = await import("../keeper/scope");
  keepToOwnPools();
  const { withRpc } = await import("../keeper/chain");
  const { flushStore, loadStore } = await import("../keeper/store");
  const { holdLease } = await import("../keeper/lease");
  const { ensureResolveSig, resolveIfDue, RESOLVE_GRACE_SECS, RESOLVE_RECHECK_SECS, TOUCH_RESOLVE_GRACE_SECS } = await import("../keeper/resolver");
  const { recycleSeed } = await import("../keeper/recycle");
  const { liveRecycleChain } = await import("../keeper/recycle-chain");
  const { solscanTx } = await import("../src/lib/config");

  const usdcAta = getAssociatedTokenAddressSync(new PublicKey(env.usdcMint), kp.publicKey);
  /** The test keeper's mUSDC: a failed read is "unavailable", never 0. */
  const walletUsdc = async (): Promise<number | null> => {
    try {
      const b = await withRpc(({ connection }) => connection.getTokenAccountBalance(usdcAta, "confirmed"));
      return Number(b.value.uiAmount ?? 0);
    } catch {
      return null;
    }
  };
  const fmtUsdc = (v: number | null) => (v == null ? "unavailable" : `${v.toFixed(2)} mUSDC`);
  /** What `sigs` moved into the test keeper's mUSDC account, from each transaction's own balances. */
  const usdcMoved = async (sigs: string[]): Promise<number | string> => {
    let total = 0;
    for (const sig of sigs) {
      let tx: ParsedTransactionWithMeta | null = null;
      for (let i = 0; i < 5 && !tx; i++) {
        if (i > 0) await sleep(2_000);
        tx = await withRpc(({ connection }) => connection.getParsedTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" })).catch(() => null);
      }
      if (!tx?.meta) return `transaction ${sig} could not be read`;
      const mine = (b: { owner?: string; mint: string }) => b.owner === me && b.mint === env.usdcMint;
      const ui = (list: typeof tx.meta.preTokenBalances) => Number(list?.find(mine)?.uiTokenAmount.uiAmountString ?? 0);
      total += ui(tx.meta.postTokenBalances) - ui(tx.meta.preTokenBalances);
    }
    return total;
  };
  const leaseHeld = (): boolean => {
    const l = holdLease();
    if (l.held) return true;
    console.log(`    stopped: the store's tick lease is held by ${l.holder} until ${new Date(l.expiresMs).toISOString()}`);
    return false;
  };

  console.log(`test keeper ${me}${dryRun ? "  (dry run: sends nothing, writes nothing)" : ""}`);
  console.log(`store ${path.basename(storeFile)}`);
  if (!dryRun && !leaseHeld()) throw new Error("another process holds this store's tick lease; refusing");
  const usdcBefore = await walletUsdc();
  console.log(`test keeper mUSDC before: ${fmtUsdc(usdcBefore)}`);

  const d = loadStore();
  const all = Object.values(d.markets);
  const todo: StoredMarket[] = [];
  for (const m of all) {
    const why = !openedHere(m)
      ? "not opened by this store (adopted); left alone"
      : nowSecs() < m.endTs
        ? `still open until ${cst(m.endTs)}; left alone`
        : m.resolved && m.residualsClaimed
          ? `already settled (${m.resolved.side.toUpperCase()}, seed recycled)`
          : null;
    if (why) console.log(`\n${m.pda}  ${m.name}\n    ${why}`);
    else todo.push(m);
  }
  if (todo.length === 0) console.log(`\nnothing to do: ${all.length} pool(s) in the store, none expired and unsettled`);

  let failures = 0;
  for (const m of todo) {
    console.log(`\n${m.pda}  ${m.name}`);
    console.log(`    ended ${cst(m.endTs)}${m.touch ? ` · touch on record (${m.touch.source} @ ${m.touch.price})` : " · no touch on record"}`);
    const onChain = await withRpc(({ client }) => client.fetchMarket(new PublicKey(m.pda))).catch((e: unknown) => {
      console.log(`    the market account could not be read: ${errText(e)}`);
      return undefined;
    });
    if (onChain === undefined) {
      failures++;
      continue;
    }
    if (!onChain) {
      console.log("    no market account at this address; left alone");
      failures++;
      continue;
    }
    if (onChain.authority.toBase58() !== me) {
      console.log(`    its authority is ${onChain.authority.toBase58()}, not the test keeper; left alone`);
      failures++;
      continue;
    }

    // 1. Resolve, as a keeper tick would.
    if (!m.resolved) {
      if (dryRun) {
        console.log(
          onChain.resolved
            ? `    would record the chain's resolution: ${onChain.winningSide === 1 ? "YES" : "NO"}`
            : `    would resolve: ${m.touch ? "YES from the touch receipt" : "from the market's history and Phoenix's mark candles (NO needs every minute covered)"}`,
        );
      } else {
        for (let i = 1; i <= RESOLVE_ATTEMPTS && !m.resolved; i++) {
          if (!leaseHeld()) break;
          const outcome = await resolveIfDue(m, nowSecs());
          flushStore(true);
          if (m.resolved) break;
          const reason = m.resolveHold?.reason ?? outcome;
          console.log(`    attempt ${i}: not resolved (${outcome}${m.resolveHold ? `: ${redact(reason)}` : ""})`);
          if (i === RESOLVE_ATTEMPTS) break;
          const grace = m.touch ? TOUCH_RESOLVE_GRACE_SECS : RESOLVE_GRACE_SECS;
          const wait = outcome === "not-yet" ? Math.max(1, m.endTs + grace - nowSecs() + 2) : RESOLVE_RECHECK_SECS + 2;
          console.log(`    reading again in ${wait} s`);
          await sleep(wait * 1000);
        }
      }
    }
    if (m.resolved) {
      if (!m.resolved.sig && !dryRun) await ensureResolveSig(m).catch(() => null);
      const sig = m.resolved.sig;
      console.log(`    outcome: ${m.resolved.side.toUpperCase()}${m.coverage ? ` (${m.coverage.minutes} of ${m.coverage.minutes} minutes of mark candles, none through K)` : ""}`);
      console.log(`    resolve: ${sig ? `${sig}  ${solscanTx(sig)}` : "signature not on record (resolved by an earlier sender)"}`);
    } else if (!dryRun) {
      console.log(`    outcome: HELD, not resolved${m.resolveHold ? `: ${redact(m.resolveHold.reason)}` : ""}; the seed stays in the pool until it resolves`);
      failures++;
      flushStore(true);
      continue;
    }

    // 2. Take the test keeper's seed back out, as the tick's recycle step would.
    if (dryRun) {
      const io = liveRecycleChain();
      const [lp, tokens] = await Promise.all([io.lp(m.pda), io.tokens(m.pda)]).catch((e: unknown) => {
        console.log(`    the keeper's position could not be read: ${errText(e)}`);
        return [undefined, undefined] as const;
      });
      if (lp !== undefined) {
        console.log(`    keeper's position: ${lp ? `${lp.shares} LP shares` : "no LP position"} · ${tokens!.yes} YES · ${tokens!.no} NO (raw)`);
        console.log(`    would recycle it (withdraw, claim residuals and winnings) once the pool is resolved`);
      }
      continue;
    }
    const sent: { what: string; sig: string }[] = [];
    const io = noting(liveRecycleChain(), sent);
    for (let i = 1; i <= RECYCLE_ATTEMPTS && !m.residualsClaimed; i++) {
      if (!leaseHeld()) break;
      const outcome = await recycleSeed(m, io);
      flushStore(true);
      if (m.residualsClaimed) break;
      console.log(`    recycle attempt ${i}: ${outcome}${m.recycle?.lastError ? ` (${redact(m.recycle.lastError)})` : ""}`);
      if (i < RECYCLE_ATTEMPTS) await sleep(RECYCLE_PAUSE_MS);
    }
    for (const s of sent) console.log(`    ${s.what}: ${s.sig}  ${solscanTx(s.sig)}`);
    const moved = await usdcMoved(sent.map((s) => s.sig));
    console.log(`    mUSDC returned: ${typeof moved === "number" ? moved.toFixed(2) : `unavailable (${moved})`}${sent.length === 0 ? " (nothing was sent)" : ""}`);
    if (m.residualsClaimed) console.log("    recycled: the chain shows the test keeper holds nothing left in this pool");
    else {
      console.log(`    NOT recycled yet${m.recycle?.lastError ? `: ${redact(m.recycle.lastError)}` : ""}; run this again later`);
      failures++;
    }
  }

  // Let the last confirmations settle before the final balance read.
  if (!dryRun && todo.length) await sleep(2_000);
  const usdcAfter = await walletUsdc();
  console.log(`\ntest keeper mUSDC after: ${fmtUsdc(usdcAfter)}${usdcBefore != null && usdcAfter != null ? ` (${usdcAfter - usdcBefore >= 0 ? "+" : ""}${(usdcAfter - usdcBefore).toFixed(2)})` : ""}`);
  if (failures) throw new Error(`${failures} pool(s) not settled; see above`);
}

// Exit once done: the RPC connection's websocket would keep the process open (and the exit releases the lease).
main().then(
  () => process.exit(0),
  (e: unknown) => {
    console.error(`recover-smoke-pools failed: ${errText(e)}`);
    process.exit(1);
  },
);
