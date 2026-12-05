/**
 * The keeper never claims winnings ahead of a buyer.
 *
 * pm-AMM pays each winning token 1 mUSDC out of the pool's vault, first come first served, and
 * refuses a claim the vault cannot cover (InsufficientVault). Its withdraw math can leave a few
 * micro-tokens more of one side in existence than the vault holds: on 5 Dec, pool 2kH6QH…
 * (ABG:SOL:DN:55.4000:1796509040:D) held 500.285176 mUSDC against 500.285295 YES, because another
 * LP's withdraw had given it 121 µ more YES than NO. Whoever claims last on such a pool is short.
 *
 * So before the keeper claims, it burns the part of its own winning tokens that the vault could
 * only pay by taking from another holder: min(held, winning supply − vault). What it then claims
 * is at most the vault's surplus over everyone else's winning tokens, and every other holder can
 * still be paid in full whatever order they claim in. On the pool above, a keeper holding 121 µYES
 * would burn 119 µ and claim 2 µ.
 *
 * (After a pull the keeper redeems every YES+NO pair, so on a touched pool it holds only the
 * unpaired, losing side and this burns nothing. It matters for a pool the keeper did not pull, and
 * for the winning side of a halt-zone or crisis pull.)
 */
import { PublicKey } from "@solana/web3.js";
import { createBurnInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { chain, cuIx, keeperPubkey, withRpc } from "./chain";
import type { StoredMarket } from "./store";

/** Raw amounts (6 dp) of one side of a resolved pool. */
export interface WinningSide {
  /** mUSDC in the pool's vault. */
  vaultRaw: bigint;
  /** Every winning token in existence (pm-AMM keeps its reserves as numbers, so all of them are outside the pool). */
  supplyRaw: bigint;
  /** The keeper's own winning tokens. */
  keeperRaw: bigint;
}

/** The keeper's winning tokens the vault cannot back once every other holder is paid. */
export function unbackedWinnings(s: WinningSide): bigint {
  const short = s.supplyRaw - s.vaultRaw;
  if (short <= 0n || s.keeperRaw <= 0n) return 0n;
  return short < s.keeperRaw ? short : s.keeperRaw;
}

/** What the keeper may claim: its winning tokens less the unbacked part (never more than the vault's surplus over the rest). */
export const claimableWinnings = (s: WinningSide): bigint => s.keeperRaw - unbackedWinnings(s);

const errText = (e: unknown) => (e instanceof Error && e.message ? e.message : String(e));

/** Raw token amount; a missing account is 0, any other failure throws (never read as 0). */
async function balance(account: PublicKey): Promise<bigint> {
  return withRpc(({ connection }) =>
    connection.getTokenAccountBalance(account, "confirmed").then(
      (b) => BigInt(b.value.amount),
      (e: unknown) => {
        if (/could not find account|Invalid param: could not find/i.test(errText(e))) return 0n;
        throw e;
      },
    ),
  );
}

/** Read the winning side of a resolved pool from chain. Throws when any of it cannot be read. */
export async function readWinningSide(m: StoredMarket): Promise<WinningSide & { mint: PublicKey; keeperAta: PublicKey }> {
  const signer = keeperPubkey();
  if (!m.resolved || !signer) throw new Error("not a resolved pool, or no keeper key");
  const pda = new PublicKey(m.pda);
  const { client } = chain();
  const mint = m.resolved.side === "yes" ? client.yesMint(pda) : client.noMint(pda);
  const keeperAta = getAssociatedTokenAddressSync(mint, signer);
  const supply = await withRpc(({ connection }) => connection.getTokenSupply(mint, "confirmed"));
  const [vaultRaw, keeperRaw] = await Promise.all([balance(client.marketVault(pda)), balance(keeperAta)]);
  return { vaultRaw, supplyRaw: BigInt(supply.value.amount), keeperRaw, mint, keeperAta };
}

/**
 * Burn the keeper's unbacked winning tokens on a resolved pool, so its claim that follows takes
 * nothing another holder is owed. Returns what was burned (raw) and the signature. Throws when the
 * pool cannot be read: the caller then claims nothing this time and tries again later.
 */
export async function burnUnbackedWinnings(m: StoredMarket): Promise<{ burnedRaw: bigint; sig: string | null }> {
  const side = await readWinningSide(m);
  const excess = unbackedWinnings(side);
  if (excess === 0n) return { burnedRaw: 0n, sig: null };
  const signer = keeperPubkey()!;
  const sig = await chain().client.sendIxs([cuIx(50_000), createBurnInstruction(side.keeperAta, side.mint, signer, excess)]);
  console.log(
    `[keeper] ${m.name}: burned ${excess} raw unbacked ${m.resolved!.side.toUpperCase()} before claiming (vault ${side.vaultRaw}, supply ${side.supplyRaw}, keeper ${side.keeperRaw}) (${sig})`,
  );
  return { burnedRaw: excess, sig };
}
