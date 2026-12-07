import type { Page, Route } from "@playwright/test";

/**
 * Keeper-state fixtures for the browser: `/api/keeper/state` is fetched live and then edited, so every
 * figure the edit does not touch (prices, pools, balances, traction) stays the keeper's own. Only the
 * regime the page is told about changes. The keeper itself is not touched: a buy, a wick or a claim
 * still goes to the live devnet keeper and lands on chain.
 *
 *   crisis   every asset in a circuit breaker, as on Dec 6 at 6:31 AM CST (FINAL_SWEEP §3 acceptance)
 *   calm     every asset NORMAL, for the specs that test what the page does in a calm market
 *            (Guardian buys only in NORMAL) without waiting for one
 */
export const SYMS = ["SOL", "BTC", "ETH"] as const;
type Json = Record<string, unknown>;

/**
 * `route.fetch()` for a handler that edits a live answer, or null when the test ended (or its page closed)
 * with this request still in flight: nobody is left to read the answer, so the request is let go. Any
 * other failure is thrown, so a keeper or site that does not answer still fails the test.
 */
export async function fetchUnlessEnded(route: Route) {
  try {
    return await route.fetch();
  } catch (e) {
    if (/Test ended|has been closed/.test(String(e))) return null;
    throw e;
  }
}

/** The page's view of the keeper, edited; returns the last body the page was given. */
export async function editKeeperState(page: Page, edit: (body: Json) => Json): Promise<() => Json | null> {
  let last: Json | null = null;
  await page.route("**/api/keeper/state", async (route) => {
    const res = await fetchUnlessEnded(route);
    if (!res) return;
    const body = (await res.json().catch(() => null)) as Json | null;
    if (!res.ok() || !body) return route.fulfill({ response: res });
    last = edit(body);
    return route.fulfill({ response: res, json: last });
  });
  return () => last;
}

export const CRISIS_TRIGGERS = {
  BTC: { kind: "move", movePct: 5.4, windowMins: 60 },
  ETH: { kind: "volatility", sigmaRatio: 2.1 },
  SOL: { kind: "volatility", sigmaRatio: 1.7 },
} as const;

/** Every asset paused: the regime, its reason, the keeper's crisis record, and its sandbox running (J3). */
export function crisisState(body: Json, now = Math.floor(Date.now() / 1000)): Json {
  const risk = (body.risk ?? {}) as Record<string, Json | undefined>;
  const since = now - 10 * 60;
  const out: Record<string, Json> = {};
  const crisis: Record<string, Json> = {};
  for (const s of SYMS) {
    out[s] = { ...(risk[s] ?? { sigmaEff: 0.85, realizedSigma: null, crisis: null }), regime: "CRISIS", regimeReason: `${s} moved too fast.`, feedAgeSecs: 1 };
    crisis[s] = { since: since + (s === "BTC" ? 0 : s === "ETH" ? 60 : 300), trigger: CRISIS_TRIGGERS[s], poolsPulled: 4, pullLatencySecs: s === "BTC" ? 28 : 6, earliestResumeTs: s === "ETH" ? null : now + 20 * 60 };
  }
  return { ...body, regime: "CRISIS", demoSimEnabled: true, demoInCrisis: true, risk: { ...risk, ...out }, crisis };
}

/** Every asset NORMAL, with no crisis on record. */
export function calmState(body: Json): Json {
  const risk = (body.risk ?? {}) as Record<string, Json | undefined>;
  const out: Record<string, Json> = {};
  for (const s of SYMS) out[s] = { ...(risk[s] ?? { sigmaEff: 0.85, realizedSigma: null }), regime: "NORMAL", regimeReason: null, crisis: null };
  return { ...body, regime: "NORMAL", haltReason: null, risk: { ...risk, ...out }, crisis: { SOL: null, BTC: null, ETH: null } };
}

export async function blockFunding(page: Page): Promise<void> {
  await page.route("**/api/cover/gas", (route) => route.fulfill({ status: 503, json: { ok: false, error: "Funding is blocked in this spec." } }));
  await page.route("https://pm-amm-devnet.vercel.app/api/faucet**", (route) => route.abort());
}
