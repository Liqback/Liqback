/**
 * Chain I/O for seed recycling (./recycle), kept apart so the logic can be tested against a
 * simulated chain. Every claim transaction first creates the keeper's token accounts it touches with
 * the IDEMPOTENT associated-token-account instruction, so a missing account can never make a claim
 * fail with AccountNotInitialized, and an account that already exists costs nothing.
 *
 * Reads throw when the RPC cannot answer: a failed read is "unavailable", never zero. A token account
 * that does not exist reads 0.
 */
import {
  PublicKey,
  TransactionMessage,
  VersionedTransaction,
  type TransactionInstruction,
} from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createBurnInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { CU, type PmAmmClient } from "@pm-amm/sdk";
import { chain, cuIx, keeperPubkey, withRpc } from "./chain";

type Shares = Parameters<PmAmmClient["ix"]["withdrawLiquidity"]>[0]["sharesToBurn"];
import { keeperEnv } from "./env";

/** What a claim (or its simulation) came to. `code` is the program's custom error code, when there is one. */
export type ClaimResult = { ok: true; sig?: string } | { ok: false; code: number | null; message: string };

export interface PoolView {
  /** Pool reserves (raw). Above zero after resolution, they are only released by withdrawing shares. */
  reserveYes: bigint;
  reserveNo: bigint;
}

export interface LpView {
  shares: bigint;
  excessYes: bigint;
  excessNo: bigint;
  /** The raw u128 share count, as the program wants it back. */
  sharesRaw: unknown;
}

export interface RecycleChain {
  pool(pda: string): Promise<PoolView | null>;
  /** The keeper's LP position in the pool; null when it has none. */
  lp(pda: string): Promise<LpView | null>;
  /** The keeper's YES and NO balances in the pool (a missing account is 0). */
  tokens(pda: string): Promise<{ yes: bigint; no: bigint }>;
  /** The pool's USDC vault (raw). */
  vault(pda: string): Promise<bigint>;
  /** Every token of `side` in existence (raw). pm-AMM keeps its reserves as numbers, so all of them are held outside the pool. */
  winningSupply(pda: string, side: "yes" | "no"): Promise<bigint>;
  /** Burn `amount` raw of the keeper's own `side` tokens (the claim guard, ./claim-guard). */
  burn(pda: string, side: "yes" | "no", amount: bigint): Promise<ClaimResult>;
  withdrawAll(pda: string, lp: LpView, simulate: boolean): Promise<ClaimResult>;
  claimResiduals(pda: string, simulate: boolean): Promise<ClaimResult>;
  claimWinnings(pda: string, simulate: boolean): Promise<ClaimResult>;
}

const big = (v: { toString(): string } | null | undefined): bigint => BigInt(v?.toString() ?? "0");

/** The program's custom error code in a simulation error or a thrown send error, when it has one. */
export function customCode(err: unknown): number | null {
  if (err && typeof err === "object" && "InstructionError" in err) {
    const detail = (err as { InstructionError: [number, unknown] }).InstructionError[1];
    if (detail && typeof detail === "object" && "Custom" in detail) return Number((detail as { Custom: number }).Custom);
  }
  const text = err instanceof Error ? err.message : typeof err === "string" ? err : JSON.stringify(err ?? "");
  const hex = /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (hex) return parseInt(hex[1], 16);
  const num = /"Custom":\s*(\d+)|Error Number: (\d+)/.exec(text);
  return num ? Number(num[1] ?? num[2]) : null;
}

const errMessage = (e: unknown): string => (e instanceof Error && e.message ? e.message : String(e)).slice(0, 300);

/** Raw token balance of one account: a missing account is 0, any other failure throws (never read as 0). */
async function tokenBalance(account: PublicKey): Promise<bigint> {
  return withRpc(({ connection }) =>
    connection.getTokenAccountBalance(account, "confirmed").then(
      (b) => BigInt(b.value.amount),
      (e: unknown) => {
        if (/could not find account|Invalid param: could not find/i.test(errMessage(e))) return 0n;
        throw e;
      },
    ),
  );
}

/** Idempotent create of the keeper's associated token accounts for these mints. */
export function ataIxs(owner: PublicKey, mints: PublicKey[]): TransactionInstruction[] {
  return mints.map((mint) => createAssociatedTokenAccountIdempotentInstruction(owner, getAssociatedTokenAddressSync(mint, owner), owner, mint));
}

/** The instructions of each claim: compute budget, idempotent token accounts, then the claim itself. */
export async function claimIxs(
  client: PmAmmClient,
  kind: "withdraw" | "residuals" | "winnings",
  a: { signer: PublicKey; market: PublicKey; usdcMint: PublicKey; shares?: unknown },
): Promise<TransactionInstruction[]> {
  const yes = client.yesMint(a.market);
  const no = client.noMint(a.market);
  if (kind === "residuals") {
    return [cuIx(CU.HEAVY), ...ataIxs(a.signer, [yes, no]), await client.ix.claimLpResiduals({ signer: a.signer, market: a.market })];
  }
  if (kind === "withdraw") {
    return [
      cuIx(CU.HEAVY),
      ...ataIxs(a.signer, [yes, no]),
      await client.ix.withdrawLiquidity({ signer: a.signer, market: a.market, sharesToBurn: a.shares as Shares, collateralMint: a.usdcMint }),
    ];
  }
  return [
    cuIx(CU.HEAVY),
    ...ataIxs(a.signer, [yes, no, a.usdcMint]),
    await client.ix.claimWinnings({ signer: a.signer, market: a.market, collateralMint: a.usdcMint }),
  ];
}

/** A token burn is one SPL instruction: the compute limit block C's guard sends it with. */
const BURN_CU = 50_000;

/** Any valid blockhash: the simulation replaces it. */
const PLACEHOLDER_BLOCKHASH = "11111111111111111111111111111111";

async function run(ixs: TransactionInstruction[], signer: PublicKey, simulate: boolean): Promise<ClaimResult> {
  if (simulate) {
    const msg = new TransactionMessage({ payerKey: signer, recentBlockhash: PLACEHOLDER_BLOCKHASH, instructions: ixs }).compileToV0Message();
    const sim = await withRpc(({ connection }) =>
      connection.simulateTransaction(new VersionedTransaction(msg), { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }),
    );
    if (!sim.value.err) return { ok: true };
    const logs = sim.value.logs?.slice(-4).join(" | ") ?? "";
    return { ok: false, code: customCode(sim.value.err), message: `${JSON.stringify(sim.value.err)} ${logs}`.slice(0, 300) };
  }
  try {
    return { ok: true, sig: await chain().client.sendIxs(ixs) };
  } catch (e) {
    return { ok: false, code: customCode(e), message: errMessage(e) };
  }
}

export function liveRecycleChain(): RecycleChain {
  const signer = (): PublicKey => {
    const pk = keeperPubkey();
    if (!pk) throw new Error("no keeper key");
    return pk;
  };
  const usdcMint = () => new PublicKey(keeperEnv().usdcMint);
  const sideMint = (pda: string, side: "yes" | "no"): PublicKey => {
    const { client } = chain();
    return side === "yes" ? client.yesMint(new PublicKey(pda)) : client.noMint(new PublicKey(pda));
  };
  const claim = async (kind: "withdraw" | "residuals" | "winnings", pda: string, simulate: boolean, shares?: unknown) => {
    const ixs = await claimIxs(chain().client, kind, { signer: signer(), market: new PublicKey(pda), usdcMint: usdcMint(), shares });
    return run(ixs, signer(), simulate);
  };
  return {
    async pool(pda) {
      const m = await withRpc(({ client }) => client.fetchMarket(new PublicKey(pda)));
      return m ? { reserveYes: big(m.reserveYes), reserveNo: big(m.reserveNo) } : null;
    },
    async lp(pda) {
      const p = await withRpc(({ client }) => client.fetchLpPosition(new PublicKey(pda), signer()));
      if (!p) return null;
      return { shares: big(p.shares), excessYes: big(p.excessYes), excessNo: big(p.excessNo), sharesRaw: p.shares };
    },
    async tokens(pda) {
      const { client } = chain();
      const market = new PublicKey(pda);
      const [yes, no] = await Promise.all([client.yesMint(market), client.noMint(market)].map((mint) => tokenBalance(getAssociatedTokenAddressSync(mint, signer()))));
      return { yes, no };
    },
    vault: (pda) => tokenBalance(chain().client.marketVault(new PublicKey(pda))),
    async winningSupply(pda, side) {
      const mint = sideMint(pda, side);
      const s = await withRpc(({ connection }) => connection.getTokenSupply(mint, "confirmed"));
      return BigInt(s.value.amount);
    },
    async burn(pda, side, amount) {
      const mint = sideMint(pda, side);
      const ix = createBurnInstruction(getAssociatedTokenAddressSync(mint, signer()), mint, signer(), amount);
      return run([cuIx(BURN_CU), ix], signer(), false);
    },
    withdrawAll: (pda, lp, simulate) => claim("withdraw", pda, simulate, lp.sharesRaw),
    claimResiduals: (pda, simulate) => claim("residuals", pda, simulate),
    claimWinnings: (pda, simulate) => claim("winnings", pda, simulate),
  };
}
