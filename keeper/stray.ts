/**
 * A promise rejection nobody handled is logged, redacted, and the process keeps running. Installed by
 * entry points only (keeper/index.ts, scripts/smoke-devnet.ts), never by a library module.
 *
 * web3.js's transaction confirm (getTransactionConfirmationPromise) starts a getSignatureStatus read
 * that nothing awaits. A 429 on that read is an unhandled rejection, and Node exits on one: that ended
 * the smoke on 5 Dec 2026 at 17:59 CST ("Connection rate limits exceeded"), and it can end the live
 * keeper mid-pass the same way. Going on is the safer choice: the pass that sent the transaction gets
 * its own result (its confirm settles on its own path), and every keeper step is idempotent over a
 * durable store, so nothing is decided by the stray read.
 *
 * From Dec 7 the keeper's own sends (the Anchor client, the pull) confirm on ./confirm's paced reader and
 * make no such read. web3.js's confirm is left on the fee grant and the test-funds claim (./core), which
 * answer a request and hold no pass.
 */

export interface StrayRejections {
  count: number;
  lastMessage: string | null;
  lastAtMs: number | null;
}

const g = globalThis as { __airbagStray?: StrayRejections; __airbagStrayHandler?: (e: unknown) => void };

/** What this process has caught so far. */
export const strayRejections = (): StrayRejections => (g.__airbagStray ??= { count: 0, lastMessage: null, lastAtMs: null });

/** The error as one short line, with URLs (an RPC URL can carry a key) and key=value secrets taken out. */
export function redactStray(e: unknown): string {
  const text = e instanceof Error ? e.message || e.name : typeof e === "string" ? e : JSON.stringify(e) ?? String(e);
  return text
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/\b(api[-_]?key|token|secret|key)=[^\s&"']+/gi, "$1=[redacted]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** Count and log one stray rejection. */
export function onStrayRejection(e: unknown, log: (line: string) => void, nowMs = Date.now()): void {
  const s = strayRejections();
  s.count += 1;
  s.lastMessage = redactStray(e);
  s.lastAtMs = nowMs;
  log(`unhandled rejection #${s.count}, running on: ${s.lastMessage}`);
}

/** Install the handler once per process; a second call changes nothing. Returns the listener. */
export function installStrayRejectionHandler(log: (line: string) => void = (line) => console.error(`[keeper] ${line}`)): (e: unknown) => void {
  if (g.__airbagStrayHandler) return g.__airbagStrayHandler;
  const listener = (e: unknown) => onStrayRejection(e, log);
  g.__airbagStrayHandler = listener;
  process.on("unhandledRejection", listener);
  return listener;
}
