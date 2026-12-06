/**
 * Test wallets hand their mUSDC back to the keeper when a run is over.
 * A demo policy that pays out moves ~$240 of test mUSDC from the keeper's pool
 * to the test wallet; without this, every smoke or e2e run makes the public
 * demo pools a little shallower.
 */
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import { createCloseAccountInstruction, createTransferInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";

export interface ReturnResult {
  sentUsdc: number;
  sig: string | null;
  note: string;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function returnTestFunds(opts: {
  connection: Connection;
  from: Keypair;
  to: PublicKey;
  mint: PublicKey;
  /** mUSDC the test wallet keeps (its own faucet grant, so later runs need no faucet). */
  keepUsdc: number;
}): Promise<ReturnResult> {
  const { connection, from, to, mint, keepUsdc } = opts;
  if (from.publicKey.equals(to)) return { sentUsdc: 0, sig: null, note: "sender is the keeper" };
  const source = getAssociatedTokenAddressSync(mint, from.publicKey);
  const dest = getAssociatedTokenAddressSync(mint, to);

  let lastError = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const bal = await connection.getTokenAccountBalance(source, "confirmed").catch(() => null);
      const raw = bal ? BigInt(bal.value.amount) : BigInt(0);
      const surplus = raw - BigInt(Math.round(keepUsdc * 1_000_000));
      if (surplus < BigInt(1_000_000)) return { sentUsdc: 0, sig: null, note: "nothing above the amount the wallet keeps" };
      if (!(await connection.getAccountInfo(dest, "confirmed"))) return { sentUsdc: 0, sig: null, note: "the keeper has no mUSDC account" };
      const tx = new Transaction().add(createTransferInstruction(source, dest, from.publicKey, surplus));
      const sig = await sendAndConfirmTransaction(connection, tx, [from], { commitment: "confirmed" });
      return { sentUsdc: Number(surplus) / 1_000_000, sig, note: "returned to the keeper" };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`could not return test mUSDC to the keeper: ${lastError.slice(0, 200)}`);
}

/**
 * A test wallet that is reused across many runs spends its fee SOL on token
 * accounts (one per pool it trades). Top it up from the devnet keeper when it
 * runs low, so a run never depends on the hosted keeper's hourly sponsorship
 * budget. A fresh visitor's wallet does not go through this: the app's own
 * faucet + sponsorship path funds it, and the judge path's first run covers that.
 */
export async function topUpTestSol(opts: {
  connection: Connection;
  from: Keypair;
  to: PublicKey;
  /** Top up when the wallet holds less than this. */
  minSol: number;
  /** Bring it back to this. */
  targetSol: number;
}): Promise<{ sentSol: number; sig: string | null; note: string }> {
  const { connection, from, to, minSol, targetSol } = opts;
  if (from.publicKey.equals(to)) return { sentSol: 0, sig: null, note: "wallet is the keeper" };
  let lastError = "";
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const have = (await connection.getBalance(to, "confirmed")) / LAMPORTS_PER_SOL;
      if (have >= minSol) return { sentSol: 0, sig: null, note: `holds ${have.toFixed(4)} SOL` };
      const lamports = Math.round((targetSol - have) * LAMPORTS_PER_SOL);
      const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports }));
      const sig = await sendAndConfirmTransaction(connection, tx, [from], { commitment: "confirmed" });
      return { sentSol: lamports / LAMPORTS_PER_SOL, sig, note: `topped up from ${have.toFixed(4)} SOL` };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`could not top up the test wallet's fee SOL: ${lastError.slice(0, 200)}`);
}

/**
 * Hand a test wallet's whole balance back to the keeper in one transaction: all its mUSDC, the rent of
 * its mUSDC account (the account is closed, rent to the keeper) and its SOL less the fee. Used after
 * the smoke proves Airbag's test-fund fallback (keeper/faucet.ts), so the proof costs only fees.
 */
export async function returnAllTestFunds(opts: {
  connection: Connection;
  from: Keypair;
  to: PublicKey;
  mint: PublicKey;
}): Promise<{ sentUsdc: number; sentSol: number; sig: string }> {
  const { connection, from, to, mint } = opts;
  if (from.publicKey.equals(to)) throw new Error("the test wallet is the keeper");
  const source = getAssociatedTokenAddressSync(mint, from.publicKey);
  const dest = getAssociatedTokenAddressSync(mint, to);
  const FEE_LAMPORTS = 5000;
  let lastError = "";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const [bal, lamports] = await Promise.all([
        connection.getTokenAccountBalance(source, "confirmed").catch(() => null),
        connection.getBalance(from.publicKey, "confirmed"),
      ]);
      const tx = new Transaction();
      const raw = bal ? BigInt(bal.value.amount) : BigInt(0);
      if (raw > BigInt(0)) tx.add(createTransferInstruction(source, dest, from.publicKey, raw));
      if (bal) tx.add(createCloseAccountInstruction(source, to, from.publicKey));
      const sol = lamports - FEE_LAMPORTS;
      if (sol > 0) tx.add(SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports: sol }));
      if (tx.instructions.length === 0) return { sentUsdc: 0, sentSol: 0, sig: "" };
      const sig = await sendAndConfirmTransaction(connection, tx, [from], { commitment: "confirmed" });
      return { sentUsdc: Number(raw) / 1_000_000, sentSol: Math.max(0, sol) / LAMPORTS_PER_SOL, sig };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  throw new Error(`could not return the test wallet's funds to the keeper: ${lastError.slice(0, 200)}`);
}
