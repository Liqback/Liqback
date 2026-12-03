/**
 * Small pure checks shared by the UI, the API routes and the tests: the
 * questions that decide whether an action may start at all.
 */
import bs58 from "bs58";

/** A Solana address is base58 for exactly 32 bytes. Anything else is refused before any network call. */
export function isSolanaAddress(input: string | null | undefined): boolean {
  const s = (input ?? "").trim();
  if (s.length < 32 || s.length > 44) return false;
  try {
    return bs58.decode(s).length === 32;
  } catch {
    return false;
  }
}

/** Why a wallet cannot pay this premium, or null when it can. */
export function fundsBlocker(balanceUsdc: number | null | undefined, premiumUsdc: number): string | null {
  const balance = Number.isFinite(balanceUsdc) ? (balanceUsdc as number) : 0;
  if (!(premiumUsdc > 0)) return "There is no price for this cover yet.";
  if (balance >= premiumUsdc) return null;
  if (balance <= 0) return `The wallet has no mUSDC yet; this cover costs ${premiumUsdc.toFixed(2)}. Open the wallet pill to fund it.`;
  return `The wallet has ${balance.toFixed(2)} mUSDC; this cover costs ${premiumUsdc.toFixed(2)}.`;
}

/** A price older than this is treated as missing: nothing is quoted or armed against it. */
export const PRICE_STALE_MS = 20_000;

export function isStale(tsMs: number | null | undefined, nowMs = Date.now(), maxAgeMs = PRICE_STALE_MS): boolean {
  return tsMs == null || !Number.isFinite(tsMs) || nowMs - tsMs > maxAgeMs;
}
