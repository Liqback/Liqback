/**
 * One mUSDC transfer from the live keeper to the e2e test keeper (scripts/lib/test-keeper.ts), only
 * with the owner's yes for that amount. The test keeper seeds its own pools like any keeper, and Predict's
 * faucet gives about 1,000 mUSDC an hour at best, so a fresh test keeper cannot reach the capital the
 * suite's caps assume (full payout caps from 12,500; several sandbox pools of 5,000 open at once).
 *
 *   - The test keeper pays the network fee and opens its own token account, so the live keeper's SOL
 *     does not move: it only signs the token transfer.
 *   - Refuses unless the key in the environment is the live keeper's, an approval is named, and the
 *     live keeper keeps at least LIVE_MIN_USDC of free mUSDC (its own payout caps stay full).
 *   - Prints both balances before and after and the signature, and checks that each moved by exactly
 *     the amount. Never prints a key or an RPC URL.
 *
 * Usage: npx tsx scripts/fund-test-keeper.ts <whole mUSDC> --approved "<who, when>"
 * First use: 30,000 mUSDC, "the owner approved, Dec 6".
 */
import "../keeper/load-env";
import { Connection, PublicKey, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { keeperEnv } from "../keeper/env";
import { LIVE_KEEPER, testKeeper } from "./lib/test-keeper";

/** Free mUSDC the live keeper keeps: its payout caps are full from 12,500 (0.4 × capital ≥ one 5,000 seed). */
const LIVE_MIN_USDC = 12_500;
const DECIMALS = 6;
const UNIT = 1_000_000;

const redact = (s: string) => s.replace(/https?:\/\/\S+/gi, "[url]");
const fmt = (raw: bigint) => (Number(raw) / UNIT).toLocaleString("en-US", { maximumFractionDigits: 6 });

async function main(): Promise<void> {
  const amount = Number(process.argv[2]);
  const at = process.argv.indexOf("--approved");
  const approved = at > 0 ? (process.argv[at + 1] ?? "").trim() : "";
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('usage: fund-test-keeper.ts <whole mUSDC> --approved "<who, when>"');
  if (!approved) throw new Error("name the approval (--approved): every top-up of the test keeper needs the owner's yes");

  const env = keeperEnv();
  const live = env.keypair;
  if (!live || live.publicKey.toBase58() !== LIVE_KEEPER) throw new Error("the key in the environment is not the live keeper's: refusing");
  const test = testKeeper();
  if (!test) throw new Error("no test keeper key in .data/e2e/: run the e2e setup once first");
  if (test.publicKey.equals(live.publicKey)) throw new Error("the test keeper is the live keeper: refusing");

  const connection = new Connection(env.rpcUrl, "confirmed");
  const mint = new PublicKey(env.usdcMint);
  const src = getAssociatedTokenAddressSync(mint, live.publicKey);
  const dst = getAssociatedTokenAddressSync(mint, test.publicKey);
  const usdc = async (ata: PublicKey): Promise<bigint> => {
    const b = await connection.getTokenAccountBalance(ata, "confirmed").catch(() => null);
    return b ? BigInt(b.value.amount) : BigInt(0);
  };
  const read = async () => ({
    liveUsdc: await usdc(src),
    testUsdc: await usdc(dst),
    liveSol: await connection.getBalance(live.publicKey, "confirmed"),
    testSol: await connection.getBalance(test.publicKey, "confirmed"),
  });

  const raw = BigInt(amount * UNIT);
  const before = await read();
  console.log(`approved      ${approved}`);
  console.log(`amount        ${amount.toLocaleString("en-US")} mUSDC  ${LIVE_KEEPER} → ${test.publicKey.toBase58()}`);
  console.log(`before        live ${fmt(before.liveUsdc)} mUSDC, ${(before.liveSol / 1e9).toFixed(9)} SOL · test ${fmt(before.testUsdc)} mUSDC, ${(before.testSol / 1e9).toFixed(9)} SOL`);
  if (before.liveUsdc - raw < BigInt(LIVE_MIN_USDC * UNIT)) {
    throw new Error(`the live keeper would keep ${fmt(before.liveUsdc - raw)} mUSDC, under ${LIVE_MIN_USDC.toLocaleString("en-US")}: refusing`);
  }

  const tx = new Transaction().add(
    createAssociatedTokenAccountIdempotentInstruction(test.publicKey, dst, test.publicKey, mint),
    createTransferCheckedInstruction(src, mint, dst, live.publicKey, raw, DECIMALS),
  );
  tx.feePayer = test.publicKey;
  const sig = await sendAndConfirmTransaction(connection, tx, [test, live], { commitment: "confirmed" });
  console.log(`signature     ${sig}`);

  const after = await read();
  console.log(`after         live ${fmt(after.liveUsdc)} mUSDC, ${(after.liveSol / 1e9).toFixed(9)} SOL · test ${fmt(after.testUsdc)} mUSDC, ${(after.testSol / 1e9).toFixed(9)} SOL`);
  const liveMoved = before.liveUsdc - after.liveUsdc;
  const testMoved = after.testUsdc - before.testUsdc;
  const exact = liveMoved === raw && testMoved === raw;
  console.log(`moved         live −${fmt(liveMoved)} · test +${fmt(testMoved)} mUSDC · ${exact ? "exactly the amount" : "NOT exactly the amount (another transaction moved mUSDC meanwhile?)"}`);
  console.log(`live SOL      ${after.liveSol === before.liveSol ? "unchanged" : `changed by ${((after.liveSol - before.liveSol) / 1e9).toFixed(9)} (other keeper activity meanwhile)`}`);
}

// Exit when done: the confirmation's websocket would otherwise keep the process open (Dec 6, 11:04).
main().then(
  () => process.exit(0),
  (e) => {
    console.error(redact((e as Error).message));
    process.exit(1);
  },
);
