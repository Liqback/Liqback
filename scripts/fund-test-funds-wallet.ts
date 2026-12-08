/**
 * One-time funding of Liqback's test-funds wallet (keeper/test-funds-wallet.ts) from the live keeper, only
 * with a named approval. Two separate steps, each its own run, the SOL first:
 *
 *   sol <SOL>           the claims' fee SOL (at most 0.02204428 a claim; 100 claims need 2.2053 with the
 *                       wallet's reserve). Refuses unless the live keeper stays above its runway warning
 *                       line afterwards: at least RUNWAY_WARN_DAYS (5) days to its 1 SOL reserve at the burn
 *                       its /api/health has measured, and at least LOW_SOL (2). A burn not measured yet is no
 *                       figure: the step refuses until /api/health shows one.
 *   usdc <whole mUSDC>  the claims' mUSDC (100 a claim). Refuses unless the live keeper keeps at least
 *                       LIVE_MIN_USDC of free mUSDC afterwards (its payout caps stay full).
 *
 *   - The test-funds wallet is derived from the live keeper's key inside this process, as the keeper derives
 *     it; its address is public and printed, its key never is.
 *   - The mUSDC step's network fee and the wallet's new token account (about 0.00204 SOL) are paid by the
 *     test-funds wallet when it already holds SOL (run the SOL step first), otherwise by the live keeper,
 *     and the run says which.
 *   - Prints both wallets' balances before and after and the signature, and checks that the amount moved
 *     exactly. Never prints a key or an RPC URL.
 *
 * Usage (once, after the deploy that ships the test-funds wallet, on the coordinator's word; the SOL first):
 *   npx tsx scripts/fund-test-funds-wallet.ts sol 2.5 --approved "the owner, Dec 6: Yes, from keeper"
 *   npx tsx scripts/fund-test-funds-wallet.ts usdc 10000 --approved "the owner's Dec 6 pack: 10,000 mUSDC"
 *   (--site <url> reads another deployment's /api/health for the burn; read-only, never printed.)
 *
 * Approvals:
 *   - 2.5 SOL: the owner answered "Yes, from keeper" on Dec 6 to "Take 2.5 devnet SOL for the new test-funds
 *     wallet from the live keeper?" (relayed by the coordinator). 2.5 SOL serves 113 claims; the mUSDC binds at 100.
 *   - 10,000 mUSDC: the owner's Dec 6 pack (DEV_PROMPT_TONIGHT Session 2), about 100 claims.
 */
import "../keeper/load-env";
import { Connection, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { keeperEnv } from "../keeper/env";
import { LOW_SOL, type KeeperHealth } from "../keeper/health";
import { KEEPER_MIN_SOL } from "../keeper/limits";
import { RUNWAY_WARN_DAYS } from "../keeper/runway";
import { testFundsWallet } from "../keeper/test-funds-wallet";
import { runwayDays } from "../src/lib/safety/runway";
import { claimsLeft } from "../src/lib/test-funds";
import { LIVE_KEEPER } from "./lib/test-keeper";

/** Free mUSDC the live keeper keeps: its payout caps are full from 12,500 (0.4 × capital ≥ one 5,000 seed). */
const LIVE_MIN_USDC = 12_500;
const DECIMALS = 6;
const UNIT = 1_000_000;
/** The test-funds wallet pays the mUSDC step's fee and token account itself once it holds this much SOL. */
const SELF_PAY_SOL = 0.003;

const redact = (s: string) => s.replace(/https?:\/\/\S+/gi, "[url]");
const arg = (name: string): string | null => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? (process.argv[at + 1] ?? "").trim() : null;
};

/**
 * The live keeper's measured SOL burn per day, from the deployed site's /api/health (a read-only GET). Throws
 * when it cannot be read, belongs to another keeper, or is not measured yet: no figure is never a safe one.
 */
async function liveBurnPerDay(): Promise<number> {
  const site = (arg("site") || "https://liqback.vercel.app").replace(/\/+$/, "");
  const res = await fetch(`${site}/api/health`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(20_000) });
  const h = (await res.json().catch(() => null)) as Partial<KeeperHealth> | null;
  if (!h || typeof h.status !== "string") throw new Error(`/api/health did not answer (HTTP ${res.status}): refusing, the keeper's burn is not known`);
  if (h.keeperPubkey !== LIVE_KEEPER) throw new Error("/api/health reports another keeper: refusing");
  const perDay = h.runway?.perDay;
  if (typeof perDay !== "number" || !Number.isFinite(perDay) || perDay < 0) {
    throw new Error("/api/health shows no measured SOL burn yet: refusing until it shows a runway");
  }
  return perDay;
}
const fmtUsdc = (raw: bigint) => (Number(raw) / UNIT).toLocaleString("en-US", { maximumFractionDigits: 6 });
const fmtSol = (lamports: number) => (lamports / LAMPORTS_PER_SOL).toFixed(9);

async function main(): Promise<void> {
  const leg = process.argv[2];
  const amount = Number(process.argv[3]);
  const at = process.argv.indexOf("--approved");
  const approved = at > 0 ? (process.argv[at + 1] ?? "").trim() : "";
  const usage = 'usage: fund-test-funds-wallet.ts usdc <whole mUSDC> | sol <SOL> --approved "<who, when>"';
  if (leg !== "usdc" && leg !== "sol") throw new Error(usage);
  if (leg === "usdc" && (!Number.isInteger(amount) || amount <= 0)) throw new Error(usage);
  if (leg === "sol" && !(Number.isFinite(amount) && amount > 0 && amount < 100)) throw new Error(usage);
  if (!approved) throw new Error("name the approval (--approved): moving the live keeper's funds needs the owner's yes");

  const env = keeperEnv();
  const live = env.keypair;
  if (!live || live.publicKey.toBase58() !== LIVE_KEEPER) throw new Error("the key in the environment is not the live keeper's: refusing");
  const wallet = testFundsWallet(live.secretKey);
  if (wallet.publicKey.equals(live.publicKey)) throw new Error("the test-funds wallet is the live keeper: refusing");

  const connection = new Connection(env.rpcUrl, "confirmed");
  const mint = new PublicKey(env.usdcMint);
  const src = getAssociatedTokenAddressSync(mint, live.publicKey);
  const dst = getAssociatedTokenAddressSync(mint, wallet.publicKey);
  const usdc = async (ata: PublicKey): Promise<bigint> => {
    // A missing token account holds 0; any other failure stops the run (never read as 0).
    const info = await connection.getAccountInfo(ata, "confirmed");
    if (!info) return BigInt(0);
    return BigInt((await connection.getTokenAccountBalance(ata, "confirmed")).value.amount);
  };
  const read = async () => ({
    liveUsdc: await usdc(src),
    fundUsdc: await usdc(dst),
    liveSol: await connection.getBalance(live.publicKey, "confirmed"),
    fundSol: await connection.getBalance(wallet.publicKey, "confirmed"),
  });
  const show = (label: string, b: Awaited<ReturnType<typeof read>>) => {
    const left = claimsLeft(Number(b.fundUsdc) / UNIT, b.fundSol / LAMPORTS_PER_SOL);
    console.log(
      `${label.padEnd(14)}live ${fmtUsdc(b.liveUsdc)} mUSDC, ${fmtSol(b.liveSol)} SOL · test-funds ${fmtUsdc(b.fundUsdc)} mUSDC, ${fmtSol(b.fundSol)} SOL (${left} claims)`,
    );
  };

  const before = await read();
  console.log(`approved      ${approved}`);
  console.log(`test-funds    ${wallet.publicKey.toBase58()} (derived from the live keeper's key)`);
  show("before", before);

  let sig: string;
  if (leg === "usdc") {
    const raw = BigInt(amount * UNIT);
    console.log(`amount        ${amount.toLocaleString("en-US")} mUSDC  ${LIVE_KEEPER} → test-funds wallet`);
    if (before.liveUsdc - raw < BigInt(LIVE_MIN_USDC * UNIT)) {
      throw new Error(`the live keeper would keep ${fmtUsdc(before.liveUsdc - raw)} mUSDC, under ${LIVE_MIN_USDC.toLocaleString("en-US")}: refusing`);
    }
    const selfPay = before.fundSol >= SELF_PAY_SOL * LAMPORTS_PER_SOL;
    const payer = selfPay ? wallet : live;
    console.log(`fee payer     ${selfPay ? "the test-funds wallet" : "the live keeper (the test-funds wallet holds no SOL yet): about 0.00204 SOL for its token account, plus the fee"}`);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, dst, wallet.publicKey, mint),
      createTransferCheckedInstruction(src, mint, dst, live.publicKey, raw, DECIMALS),
    );
    tx.feePayer = payer.publicKey;
    sig = await sendAndConfirmTransaction(connection, tx, selfPay ? [wallet, live] : [live], { commitment: "confirmed" });
    console.log(`signature     ${sig}`);
    const after = await read();
    show("after", after);
    const liveMoved = before.liveUsdc - after.liveUsdc;
    const fundMoved = after.fundUsdc - before.fundUsdc;
    const exact = liveMoved === raw && fundMoved === raw;
    console.log(`moved         live −${fmtUsdc(liveMoved)} · test-funds +${fmtUsdc(fundMoved)} mUSDC · ${exact ? "exactly the amount" : "NOT exactly the amount (another transaction moved mUSDC meanwhile?)"}`);
    console.log(`live SOL      ${after.liveSol === before.liveSol ? "unchanged" : `changed by ${fmtSol(after.liveSol - before.liveSol)} (${selfPay ? "other keeper activity meanwhile" : "the token account and fee, plus any other keeper activity"})`}`);
    if (!exact) process.exitCode = 2;
    return;
  }

  const lamports = Math.round(amount * LAMPORTS_PER_SOL);
  console.log(`amount        ${amount} SOL  ${LIVE_KEEPER} → test-funds wallet`);
  const keeps = before.liveSol - lamports - 5_000;
  if (keeps < LOW_SOL * LAMPORTS_PER_SOL) {
    throw new Error(`the live keeper would keep ${fmtSol(keeps)} SOL, under ${LOW_SOL}: refusing`);
  }
  // The runway warning line: /api/health warns under RUNWAY_WARN_DAYS to the reserve at the measured burn.
  const perDay = await liveBurnPerDay();
  const daysNow = runwayDays(before.liveSol / LAMPORTS_PER_SOL, { perDay }, KEEPER_MIN_SOL);
  const daysAfter = runwayDays(keeps / LAMPORTS_PER_SOL, { perDay }, KEEPER_MIN_SOL);
  const days = (d: number | null) => (d == null ? "unknown" : Number.isFinite(d) ? `${d.toFixed(1)} days` : "no burn");
  console.log(`runway        ${days(daysNow)} → ${days(daysAfter)} to the ${KEEPER_MIN_SOL} SOL reserve at ${perDay.toFixed(3)} SOL/day (warning line ${RUNWAY_WARN_DAYS} days)`);
  if (daysAfter == null || daysAfter < RUNWAY_WARN_DAYS) {
    throw new Error(`the live keeper's runway would be ${days(daysAfter)}, under its ${RUNWAY_WARN_DAYS}-day warning line: refusing`);
  }
  const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: live.publicKey, toPubkey: wallet.publicKey, lamports }));
  tx.feePayer = live.publicKey;
  sig = await sendAndConfirmTransaction(connection, tx, [live], { commitment: "confirmed" });
  console.log(`signature     ${sig}`);
  const after = await read();
  show("after", after);
  const fundMoved = after.fundSol - before.fundSol;
  const liveMoved = before.liveSol - after.liveSol;
  const exact = fundMoved === lamports;
  console.log(`moved         test-funds +${fmtSol(fundMoved)} SOL · ${exact ? "exactly the amount" : "NOT exactly the amount"} · live −${fmtSol(liveMoved)} SOL (the amount plus a 0.000005 fee, and any other keeper activity)`);
  if (!exact) process.exitCode = 2;
}

// Exit when done: the confirmation's websocket would otherwise keep the process open (Dec 6, 11:04).
main().then(
  () => process.exit(process.exitCode ?? 0),
  (e) => {
    console.error(redact((e as Error).message));
    process.exit(1);
  },
);
