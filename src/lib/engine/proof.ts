/**
 * Touch proof receipt codec. The keeper publishes this text on-chain as a memo
 * the moment a path first touches K, so anyone can audit why a pool resolved
 * YES: price, source, time and the min/max path at the touch.
 */
import type { TouchProof, TouchRule } from "../types";

export const MEMO_TAG = "ABG-TOUCH/1";

/**
 * The fields after `sim` are optional and only written when the receipt has them (the two-sample touch rule):
 * `rule` (mark | 2of3), `cts`/`cpx` (keeper time and deciding price at the confirming sample), and the source
 * times of the first sample: `mts` (Phoenix mark), `ots` (Phoenix oracle), `pts` (Pyth publish_time), unix s.
 * Hyperliquid receipts (src=hyperliquid-mark) add `cmts`, the venue's time for the mark at the confirming sample, and
 * `ep`, the endpoint the prices were read from; their `mts` is the venue's time at the first sample. Phoenix
 * receipts never carry `cmts` or `ep`, so their memo text is unchanged. Jupiter receipts (src=jupiter-oracle) carry the
 * same keys, with `ep` = `solana:<oracle account>` and `mts`/`cmts` the oracle's on-chain publish times, and add `slot`
 * and `cslot`, the Solana slots the two deciding reads were answered at.
 * A decoder that predates them ignores keys it does not know, and this one reads memos without them.
 */
export function encodeTouchMemo(m: { name: string }, p: TouchProof): string {
  const opt = (k: string, v: number | string | undefined) => (v != null && v !== "" ? [`${k}=${v}`] : []);
  return [
    MEMO_TAG,
    m.name,
    `px=${p.price}`,
    `src=${p.source}`,
    `ts=${p.ts}`,
    `mark=${p.mark}`,
    `oracle=${p.oracle}`,
    ...(p.pyth != null ? [`pyth=${p.pyth}`] : []),
    `min=${p.min}`,
    `max=${p.max}`,
    `sim=${p.simulated ? 1 : 0}`,
    ...opt("rule", p.rule),
    ...opt("cts", p.confirmTs),
    ...opt("cpx", p.confirmPx),
    ...opt("mts", p.markTs),
    ...opt("ots", p.oracleTs),
    ...opt("pts", p.pythTs),
    ...opt("cmts", p.confirmMarkTs),
    ...opt("ep", p.endpoint),
    ...opt("slot", p.slot),
    ...opt("cslot", p.confirmSlot),
  ].join("|");
}

const RULES: readonly TouchRule[] = ["mark", "2of3"];

export function decodeTouchMemo(memo: string): { name: string; proof: TouchProof } | null {
  const at = memo.indexOf(MEMO_TAG);
  if (at < 0) return null;
  const parts = memo.slice(at).split("|");
  if (parts.length < 8) return null;
  const kv = new Map<string, string>();
  for (const part of parts.slice(2)) {
    const i = part.indexOf("=");
    if (i > 0) kv.set(part.slice(0, i), part.slice(i + 1));
  }
  const n = (k: string) => Number(kv.get(k));
  if (!Number.isFinite(n("px")) || !Number.isFinite(n("ts"))) return null;
  // Optional keys: undefined when absent (JSON drops them, as it does `pyth`).
  const opt = (k: string): number | undefined => (kv.has(k) && Number.isFinite(n(k)) ? n(k) : undefined);
  const rule = RULES.find((r) => r === kv.get("rule"));
  return {
    name: parts[1],
    proof: {
      price: n("px"),
      source: (kv.get("src") ?? "phoenix-mark") as TouchProof["source"],
      ts: n("ts"),
      mark: n("mark"),
      oracle: n("oracle"),
      pyth: kv.has("pyth") ? n("pyth") : undefined,
      min: n("min"),
      max: n("max"),
      simulated: kv.get("sim") === "1",
      rule,
      confirmTs: opt("cts"),
      confirmPx: opt("cpx"),
      markTs: opt("mts"),
      oracleTs: opt("ots"),
      pythTs: opt("pts"),
      confirmMarkTs: opt("cmts"),
      endpoint: kv.get("ep") || undefined,
      slot: opt("slot"),
      confirmSlot: opt("cslot"),
    },
  };
}
