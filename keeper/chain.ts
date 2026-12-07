/**
 * Keeper chain access: a signing pm-AMM client for the keeper wallet (the
 * authority of every ABG: market), with RPC failover.
 */
import {
  ComputeBudgetProgram,
  Connection,
  LAMPORTS_PER_SOL,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  type ConfirmOptions,
  type Signer,
  type Transaction,
  type VersionedTransaction,
} from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient, type MarketAccount } from "@pm-amm/sdk";
import { keypairWallet } from "../src/lib/pmamm-kit/burner";
import { sendRawAndConfirm } from "./confirm";
import { keeperEnv } from "./env";

export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
/** Size of the current Market account layout. */
export const MARKET_ACCOUNT_SIZE = 443;

interface Chain {
  connection: Connection;
  client: PmAmmClient;
  rpcUrl: string;
  rpcIndex: number;
}

const g = globalThis as unknown as { __airbagChain?: Chain };

/**
 * The Anchor provider behind every keeper send (`client.sendIxs`, `client.send.*`). It signs and sends
 * as AnchorProvider does, with the same options, and then waits for the confirmation on the keeper's
 * one paced status reader (./confirm) instead of web3.js's own confirm. That confirm made a
 * getSignatureStatus read per transaction that nothing awaited and that web3.js retried four times on a
 * 429 (see ./stray): refused calls the public RPC counts against the same 10-per-window limit the
 * pull's confirmations need. The outcomes are the ones callers already handle: a signature, the send's
 * own error, the transaction's error, or "not confirmed in 30 s" (web3.js's `TransactionExpiredTimeoutError`).
 */
export class PacedProvider extends AnchorProvider {
  constructor(
    connection: Connection,
    wallet: ConstructorParameters<typeof AnchorProvider>[1],
    opts: ConfirmOptions,
    private readonly rpcUrl: string,
  ) {
    super(connection, wallet, opts);
  }

  override async sendAndConfirm(tx: Transaction | VersionedTransaction, signers?: Signer[], opts?: ConfirmOptions): Promise<string> {
    const o = opts ?? this.opts;
    if ("version" in tx) {
      if (signers) tx.sign(signers);
    } else {
      tx.feePayer = tx.feePayer ?? this.wallet.publicKey;
      if (!tx.recentBlockhash || tx.recentBlockhash === "11111111111111111111111111111111") {
        tx.recentBlockhash = (await this.connection.getLatestBlockhash(o.preflightCommitment)).blockhash;
      }
      for (const s of signers ?? []) tx.partialSign(s);
    }
    const signed = await this.wallet.signTransaction(tx);
    return sendRawAndConfirm({ chain: () => ({ connection: this.connection, rpcUrl: this.rpcUrl }), sleep }, signed.serialize(), {
      skipPreflight: o.skipPreflight,
      preflightCommitment: o.preflightCommitment || o.commitment,
      maxRetries: o.maxRetries,
      minContextSlot: o.minContextSlot,
    });
  }
}

function build(rpcIndex: number): Chain {
  const env = keeperEnv();
  const urls = [env.rpcUrl, ...env.rpcFallbacks];
  const rpcUrl = urls[rpcIndex % urls.length];
  const connection = new Connection(rpcUrl, "confirmed");
  const programId = new PublicKey(env.programId);
  const mint = new PublicKey(env.usdcMint);
  const client = env.keypair
    ? PmAmmClient.fromProvider(
        new PacedProvider(connection, keypairWallet(env.keypair), { commitment: "confirmed" }, rpcUrl),
        programId,
        mint,
      )
    : PmAmmClient.readOnly(connection, programId, mint);
  return { connection, client, rpcUrl, rpcIndex };
}

export function chain(): Chain {
  return (g.__airbagChain ??= build(0));
}

/** Move to the next configured RPC (Helius → OrbitFlare → public). */
export function rotateRpc(): void {
  const env = keeperEnv();
  const n = 1 + env.rpcFallbacks.length;
  if (n <= 1) return;
  g.__airbagChain = build((chain().rpcIndex + 1) % n);
}

export const keeperPubkey = (): PublicKey | null => keeperEnv().keypair?.publicKey ?? null;

const isRateLimit = (e: unknown): boolean =>
  /429|Too Many Requests|rate limit|fetch failed|ECONNRESET|ETIMEDOUT|timed out/i.test(
    e instanceof Error ? e.message : String(e),
  );

/** Run an RPC read; on a rate-limit/network error rotate RPC and retry once. */
export async function withRpc<T>(fn: (c: Chain) => Promise<T>): Promise<T> {
  try {
    return await fn(chain());
  } catch (e) {
    if (!isRateLimit(e)) throw e;
    rotateRpc();
    await new Promise((r) => setTimeout(r, 400));
    return fn(chain());
  }
}

export async function keeperBalances(): Promise<{ sol: number; usdc: number }> {
  const pk = keeperPubkey();
  if (!pk) return { sol: 0, usdc: 0 };
  return withRpc(async ({ connection }) => {
    const ata = getAssociatedTokenAddressSync(new PublicKey(keeperEnv().usdcMint), pk);
    const [lamports, usdc] = await Promise.all([
      connection.getBalance(pk),
      connection
        .getTokenAccountBalance(ata)
        .then((b) => Number(b.value.uiAmount ?? 0))
        .catch(() => 0),
    ]);
    return { sol: lamports / LAMPORTS_PER_SOL, usdc };
  });
}

type MarketNs = {
  market: {
    all(filters: unknown[]): Promise<{ publicKey: PublicKey; account: MarketAccount }[]>;
    fetchMultiple(a: PublicKey[]): Promise<(MarketAccount | null)[]>;
  };
};
const marketNs = (c: PmAmmClient): MarketNs["market"] =>
  (c.program.account as unknown as MarketNs).market;

/** Every market whose authority is the keeper (one getProgramAccounts with memcmp). */
export async function fetchKeeperMarkets(): Promise<{ publicKey: PublicKey; account: MarketAccount }[]> {
  const pk = keeperPubkey();
  if (!pk) return [];
  return withRpc(({ client }) =>
    marketNs(client).all([
      { dataSize: MARKET_ACCOUNT_SIZE },
      { memcmp: { offset: 8, bytes: pk.toBase58() } }, // authority follows the 8-byte discriminator
    ]),
  );
}

export async function fetchMarketsBatch(pdas: string[]): Promise<(MarketAccount | null)[]> {
  if (pdas.length === 0) return [];
  return withRpc(({ client }) => marketNs(client).fetchMultiple(pdas.map((p) => new PublicKey(p))));
}

/** The keeper's LP shares in one pool, read together with the pool's market account (see `fetchKeeperLp`). */
export interface KeeperLpRead {
  /** The pool's market account came back in the same read. False: this node does not show the pool, and the read says nothing. */
  seen: boolean;
  /** The keeper's LP shares (raw). Null: it has no LP position account in the pool. */
  shares: bigint | null;
  /** The mUSDC the position records as deposited (`collateralDeposited`, raw, 6 decimals). Null without a position. */
  deposited?: bigint | null;
}

/** Pools per getMultipleAccounts call: two accounts each, inside the RPC's 100-account limit. */
const LP_READ_POOLS = 50;

/**
 * The keeper's LP shares in each of `pdas`, in order, with the deposit its position records. Each
 * pool's market account and the keeper's LP position come back from the same getMultipleAccounts
 * call, so from one slot: a node that does not show a pool yet cannot pass for a pool the keeper holds
 * nothing in. One call per 50 pools. Throws when the RPC cannot answer; a position that is not the
 * keeper's in that pool reads as unseen.
 */
export async function fetchKeeperLp(pdas: string[]): Promise<KeeperLpRead[]> {
  const pk = keeperPubkey();
  if (!pk || pdas.length === 0) return pdas.map(() => ({ seen: false, shares: null }));
  const out: KeeperLpRead[] = [];
  for (let i = 0; i < pdas.length; i += LP_READ_POOLS) {
    const pools = pdas.slice(i, i + LP_READ_POOLS).map((p) => new PublicKey(p));
    const reads = await withRpc(async ({ client, connection }) => {
      const keys = pools.flatMap((m) => [m, client.lpPosition(m, pk)]);
      const infos = await connection.getMultipleAccountsInfo(keys, "confirmed");
      const program = client.program.programId;
      // The account's name as the client's own IDL spells it ("lpPosition" in the SDK's).
      const lpName = (client.program.idl.accounts ?? []).find((a) => a.name.toLowerCase() === "lpposition")?.name ?? "lpPosition";
      return pools.map((market, j): KeeperLpRead => {
        const m = infos[2 * j];
        const lp = infos[2 * j + 1];
        if (!m || !m.owner.equals(program)) return { seen: false, shares: null };
        if (!lp) return { seen: true, shares: null };
        try {
          if (!lp.owner.equals(program)) return { seen: false, shares: null };
          const pos = client.program.coder.accounts.decode(lpName, lp.data) as {
            owner: PublicKey;
            market: PublicKey;
            shares: { toString(): string };
            collateralDeposited?: { toString(): string } | null;
          };
          if (!pos.owner.equals(pk) || !pos.market.equals(market)) return { seen: false, shares: null };
          const deposited = pos.collateralDeposited != null ? BigInt(pos.collateralDeposited.toString()) : null;
          return { seen: true, shares: BigInt(pos.shares.toString()), deposited };
        } catch {
          return { seen: false, shares: null };
        }
      });
    });
    out.push(...reads);
  }
  return out;
}

export function memoIx(text: string, signer: PublicKey): TransactionInstruction {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: [{ pubkey: signer, isSigner: true, isWritable: false }],
    data: Buffer.from(text, "utf8"),
  });
}

/**
 * A no-op that makes a transaction show up in `account`'s signature history:
 * a 0-lamport self-transfer carrying `account` as an extra read-only key (the
 * System program ignores extra keys). Costs ~150 CU and cannot fail on the
 * state of `account`, unlike calling into the pm-AMM program.
 */
export function referenceIx(signer: PublicKey, account: PublicKey): TransactionInstruction {
  const ix = SystemProgram.transfer({ fromPubkey: signer, toPubkey: signer, lamports: 0 });
  ix.keys.push({ pubkey: account, isSigner: false, isWritable: false });
  return ix;
}

export const cuIx = (units: number) => ComputeBudgetProgram.setComputeUnitLimit({ units });

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
