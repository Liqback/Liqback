/**
 * npx tsx scripts/burst-test.ts [--target <site or keeper URL>] [--calls 100]
 *
 * P0-1 acceptance: 100 calls that would each open a new cover pool, from this one IP, inside a
 * minute. Every call asks for a different window / side / trigger on the SOL demo pool, so none
 * can join a pool an earlier call opened. The keeper must open at most 5 (the per-IP and global
 * per-minute caps) and answer the rest with 429 + retryAfter.
 *
 * Spends at most 5 pools of keeper rent (5 × 0.0278 = 0.139 devnet SOL) plus their seed, which the
 * keeper recycles after they resolve. Run it against a site (default: the production site, so the
 * whole path is tested: Vercel forwards this machine's IP to the keeper with the proxy secret) or
 * straight against the keeper. Never against a local `next start`: that is the operator's server,
 * which the per-IP caps do not apply to.
 */
const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const target = opt("target", "https://airbag-seven.vercel.app").replace(/\/+$/, "");
const calls = Math.max(1, Math.min(200, Number(opt("calls", "100"))));
if (/localhost|127\.0\.0\.1|\[::1\]/.test(target)) {
  console.error("Refusing a local target: a local server is the operator's and skips the per-IP caps.");
  process.exit(2);
}
const viaKeeper = /fly\.dev/.test(target);
const marketUrl = viaKeeper ? `${target}/market` : `${target}/api/cover/market`;
const stateUrl = viaKeeper ? `${target}/state` : `${target}/api/keeper/state`;

const DURATIONS = ["5m", "15m", "1h", "24h"] as const;
const SIDES = ["long", "short"] as const;
const MOVES = [1, 2, 3, 5, 8] as const;
const bodies = DURATIONS.flatMap((duration) => SIDES.flatMap((side) => MOVES.map((movePct) => ({ symbol: "SOL", side, movePct, duration, demo: true }))));

async function keeperSol(): Promise<number | null> {
  try {
    const r = await fetch(stateUrl, { cache: "no-store" });
    const j = (await r.json()) as { keeperSol?: number };
    return typeof j.keeperSol === "number" ? j.keeperSol : null;
  } catch {
    return null;
  }
}

async function main() {
  console.log(`burst: ${calls} pool-opening calls → ${marketUrl}`);
  const solBefore = await keeperSol();
  const started = Date.now();
  const results: { status: number; created: boolean; code?: string; retryAfter?: number; header: string | null; pda?: string }[] = [];
  // Ten at a time: a real burst, without opening hundreds of sockets.
  for (let i = 0; i < calls; i += 10) {
    const batch = Array.from({ length: Math.min(10, calls - i) }, (_, k) => bodies[(i + k) % bodies.length]);
    const answers = await Promise.all(
      batch.map(async (body) => {
        const r = await fetch(marketUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; created?: boolean; code?: string; retryAfter?: number; market?: { pda: string } };
        return { status: r.status, created: Boolean(j.ok && j.created), code: j.code, retryAfter: j.retryAfter, header: r.headers.get("retry-after"), pda: j.market?.pda };
      }),
    );
    results.push(...answers);
  }
  const secs = (Date.now() - started) / 1000;
  const created = results.filter((r) => r.created);
  const limited = results.filter((r) => r.status === 429);
  const byStatus = results.reduce<Record<string, number>>((m, r) => ((m[`${r.status}${r.code ? ` ${r.code}` : ""}`] = (m[`${r.status}${r.code ? ` ${r.code}` : ""}`] ?? 0) + 1), m), {});
  // Give the keeper's balance cache (30 s) time to see the spend.
  await new Promise((r) => setTimeout(r, 35_000));
  const solAfter = await keeperSol();

  console.log(`done in ${secs.toFixed(1)} s`);
  console.log(`answers: ${Object.entries(byStatus).map(([k, v]) => `${k} ×${v}`).join(" · ")}`);
  console.log(`pools opened: ${created.length}${created.length ? ` (${created.map((r) => r.pda).join(", ")})` : ""}`);
  console.log(`429s with retryAfter and a Retry-After header: ${limited.filter((r) => r.retryAfter && r.header).length} of ${limited.length}`);
  if (solBefore != null && solAfter != null) {
    console.log(`keeper SOL: ${solBefore.toFixed(4)} → ${solAfter.toFixed(4)} (Δ ${(solAfter - solBefore).toFixed(4)}; budget for 5 pools −0.139)`);
  }
  const pass = created.length <= 5 && limited.every((r) => r.retryAfter && r.header);
  console.log(pass ? "PASS: at most 5 pools in the minute, every refusal says when to retry" : "FAIL");
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
