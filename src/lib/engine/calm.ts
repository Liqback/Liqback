/**
 * Which failures the cover card answers with a calm notice and a "Try again" key, rather than a red
 * line: the ones a second tap a few seconds later can fix (a rate-limited or slow devnet RPC, a pool
 * not visible yet, a busy Phoenix or keeper). A refusal that waiting will not change (not enough
 * mUSDC, a cancelled signature, a pool that cannot be priced) keeps its plain red line.
 */
const RETRYABLE = [
  /rate-limit/i,
  /having trouble/i,
  /could not reach devnet/i,
  /slow to confirm/i,
  /not visible on devnet yet/i,
  /\bbusy\b/i,
  /try again in/i,
  /tap again in a (moment|few seconds)/i,
];

export function retryableError(message: string | null | undefined): boolean {
  const m = (message ?? "").trim();
  return m.length > 0 && RETRYABLE.some((r) => r.test(m));
}
