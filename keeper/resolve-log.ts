/**
 * Reading a pm-AMM resolution out of a transaction's program logs (pure).
 *
 * A successful resolve logs, in order:
 *   Program <pm-AMM id> invoke [1]
 *   Program log: Instruction: ResolveMarket
 *   Program log: Market <id> resolved: winning_side=Yes
 *   Program <pm-AMM id> success
 */
const RESOLVE_LINE = "Program log: Instruction: ResolveMarket";

/** The winning side if these logs are a successful top-level ResolveMarket of `programId`, else null. */
export function resolveFromLogs(logs: readonly string[] | null | undefined, programId: string): "yes" | "no" | null {
  if (!logs?.length) return null;
  const start = logs.indexOf(`Program ${programId} invoke [1]`);
  if (start < 0) return null;
  const end = logs.indexOf(`Program ${programId} success`, start);
  if (end < 0) return null; // failed or truncated: not a resolution
  // Only lines the pm-AMM program itself logged at the top level of that invocation count.
  // (A memo logs `Program log: Memo (len …): "…"`, so text inside a memo can never equal these lines.)
  const own = logs.slice(start + 1, end);
  if (own.some((l) => / invoke \[\d+\]$/.test(l))) return null; // unexpected inner call: do not guess
  if (!own.includes(RESOLVE_LINE)) return null;
  const side = own.map((l) => /^Program log: Market \d+ resolved: winning_side=(Yes|No)$/.exec(l)?.[1]).find(Boolean);
  return side === "Yes" ? "yes" : side === "No" ? "no" : null;
}

const RESOLVE_SIG_RETRY_MS = 30_000;
const RESOLVE_SIG_MAX_ATTEMPTS = 5;

/** True when a resolved pool still lacks its signature and another look at the chain is due. */
export function resolveSigDue(
  m: { resolved: { sig: string | null } | null; resolveSigAttempts?: number; lastResolveSigAttemptMs?: number },
  nowMs: number,
): boolean {
  if (!m.resolved || m.resolved.sig) return false;
  if ((m.resolveSigAttempts ?? 0) >= RESOLVE_SIG_MAX_ATTEMPTS) return false;
  return nowMs - (m.lastResolveSigAttemptMs ?? 0) >= RESOLVE_SIG_RETRY_MS;
}
