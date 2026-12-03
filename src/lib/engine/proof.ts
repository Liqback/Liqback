/**
 * Touch proof receipt codec. The keeper publishes this text on-chain as a memo
 * the moment a path first touches K, so anyone can audit why a pool resolved
 * YES: price, source, time and the min/max path at the touch.
 */
import type { TouchProof } from "../types";

export const MEMO_TAG = "ABG-TOUCH/1";

export function encodeTouchMemo(m: { name: string }, p: TouchProof): string {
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
  ].join("|");
}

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
    },
  };
}
